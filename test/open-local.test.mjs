import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { fileURLToPath } from "node:url";

import {
  buildLocalOpenerEnv,
  createLocalBrowserOpener,
  resolveLocalOpener,
} from "../server/open-local.mjs";
import { extractLastHttpUrl } from "../src/openLocalBrowser.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function fakeChild({ emitError = null, exitCode = null, stderrText = "" } = {}) {
  const child = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stderr.setEncoding = () => {};
  child.unref = () => {};
  queueMicrotask(() => {
    if (emitError) {
      child.emit("error", new Error(emitError));
      return;
    }
    if (exitCode !== null) {
      if (stderrText) child.stderr.emit("data", stderrText);
      child.emit("close", exitCode);
    }
  });
  return child;
}

test("buildLocalOpenerEnv 剥离 shim 目录与浏览器相关环境变量", () => {
  const env = buildLocalOpenerEnv(
    {
      PATH: "/usr/bin:/Users/a/.cache/piweb/browser-shim:/bin",
      BROWSER: "/Users/a/.cache/piweb/browser-shim/piweb-open",
      npm_config_browser: "/Users/a/.cache/piweb/browser-shim/piweb-open",
      ZDOTDIR: "/Users/a/.cache/piweb/browser-shim/zsh",
      PIWEB_ORIG_ZDOTDIR: "/Users/a",
      PIWEB_OPEN_URL: "http://127.0.0.1:1/api/open-url",
      PIWEB_OPEN_TOKEN: "secret",
      HOME: "/Users/a",
    },
    { shimDir: "/Users/a/.cache/piweb/browser-shim" },
  );
  assert.equal(env.PATH, "/usr/bin:/bin");
  for (const k of ["BROWSER", "npm_config_browser", "ZDOTDIR", "PIWEB_ORIG_ZDOTDIR", "PIWEB_OPEN_URL", "PIWEB_OPEN_TOKEN"]) {
    assert.equal(env[k], undefined, `${k} 应被清除`);
  }
  assert.equal(env.HOME, "/Users/a");
});

test("resolveLocalOpener 平台分支与绝对路径防 shim 截获", () => {
  const baseEnv = { PATH: "/shim:/usr/bin", DISPLAY: ":0" };
  const mac = resolveLocalOpener({ platform: "darwin", baseEnv, shimDir: "/shim", openBin: "/usr/bin/open" });
  assert.equal(mac.cmd, "/usr/bin/open");
  assert.deepEqual(mac.buildArgs("https://example.com/a"), ["https://example.com/a"]);
  assert.equal(mac.env.PATH, "/usr/bin");

  const macMissing = resolveLocalOpener({ platform: "darwin", baseEnv, existsSync: () => false });
  assert.equal(macMissing.code, "LOCAL_BROWSER_UNAVAILABLE");

  const linHeadless = resolveLocalOpener({ platform: "linux", baseEnv: { PATH: "/shim:/usr/bin" }, shimDir: "/shim", osRelease: "5.15.0" });
  assert.equal(linHeadless.code, "LOCAL_BROWSER_NO_DISPLAY");

  const linDesktop = resolveLocalOpener({ platform: "linux", baseEnv: { ...baseEnv }, shimDir: "/shim", existsSync: () => true });
  assert.equal(linDesktop.cmd, "/usr/bin/xdg-open");

  const win = resolveLocalOpener({ platform: "win32", baseEnv: { SystemRoot: "C:\\Windows" } });
  assert.match(win.cmd, /rundll32\.exe$/i);
  assert.deepEqual(win.buildArgs("https://example.com"), ["url.dll,FileProtocolHandler", "https://example.com"]);
});

test("createLocalBrowserOpener：URL 白名单、成功/失败分类、限流与真实子进程拉起", async (t) => {
  // 用假 spawnFn 测失败与限流
  const calls = [];
  let fakeMode = "ok";
  const opener = createLocalBrowserOpener({
    platform: "darwin",
    baseEnv: { PATH: "/shim:/usr/bin", BROWSER: "/shim/piweb-open" },
    shimDir: "/shim",
    minIntervalMs: 1000,
    windowMs: 60_000,
    maxPerWindow: 3,
    settleMs: 60,
    spawnFn: (cmd, args, opts) => {
      calls.push({ cmd, args, env: opts.env });
      return fakeChild({ exitCode: 0 });
    },
  });

  for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "ftp://a.com/x", "", "  "]) {
    const r = await opener.open(bad);
    assert.equal(r.status, 400, `应拒绝 ${bad}`);
  }
  assert.equal(calls.length, 0, "非法 URL 不应启动任何子进程");

  // 第 1 次成功
  const r1 = await opener.open("https://example.com/1");
  assert.equal(r1.ok, true);
  assert.equal(calls[0].cmd, "/usr/bin/open");
  assert.ok(!calls[0].env.PATH.includes("/shim"), "spawn 的 PATH 不能包含 shim");
  assert.equal(calls[0].env.BROWSER, undefined);

  // 紧跟的第 2 次触发最小间隔限流 429
  const rLimited = await opener.open("https://example.com/2");
  assert.equal(rLimited.status, 429);
  assert.equal(rLimited.code, "LOCAL_OPEN_RATE_LIMITED");
  assert.equal(calls.length, 1, "限流请求不应调用 spawn");

  // 测试 exit 1 与 spawn error（直接新建最小间隔为 0 的实例避免互相干扰）
  const failOpener = createLocalBrowserOpener({
    platform: "darwin",
    baseEnv: { PATH: "/usr/bin" },
    minIntervalMs: 0,
    spawnFn: (_c, _a, _o) => fakeMode === "exit-1" ? fakeChild({ exitCode: 1, stderrText: "no default browser" }) : fakeChild({ emitError: "ENOENT" }),
  });
  fakeMode = "exit-1";
  const rExit = await failOpener.open("https://example.com");
  assert.equal(rExit.ok, false);
  assert.equal(rExit.code, "LOCAL_BROWSER_UNAVAILABLE");
  assert.match(rExit.error, /no default browser/);

  fakeMode = "spawn-err";
  const rErr = await failOpener.open("https://example.com");
  assert.equal(rErr.ok, false);
  assert.match(rErr.error, /ENOENT/);

  // 长时间存活（超过 settleMs 不退出）也视为已拉起
  const longRunOpener = createLocalBrowserOpener({
    platform: "darwin",
    baseEnv: { PATH: "/usr/bin" },
    minIntervalMs: 0,
    settleMs: 30,
    spawnFn: () => fakeChild({ exitCode: null }),
  });
  assert.equal((await longRunOpener.open("https://example.com/live")).ok, true);

  // 真实子进程：openBin 指向一个临时脚本，记录收到的参数与清理后的 PATH，不弹真实浏览器
  const temp = await mkdtemp(join(tmpdir(), "piweb-local-open-bin-"));
  t.after(async () => { await rm(temp, { recursive: true, force: true }); });
  const binScript = join(temp, "fake-open.sh");
  const outFile = join(temp, "result.json");
  await writeFile(
    binScript,
    `#!/bin/sh\nprintf '%s\\n' "$1" "$PATH" "\${BROWSER-unset}" > ${JSON.stringify(outFile)}\n`,
    { mode: 0o755 },
  );
  const realOpener = createLocalBrowserOpener({
    platform: "darwin",
    openBin: binScript,
    baseEnv: { PATH: `${temp}/shim:/usr/bin:/bin`, BROWSER: `${temp}/shim/piweb-open` },
    shimDir: `${temp}/shim`,
    minIntervalMs: 0,
    settleMs: 3000,
  });
  const rr = await realOpener.open("https://real.example.com/path?q=1");
  assert.equal(rr.ok, true, JSON.stringify(rr));
  const lines = (await readFile(outFile, "utf8")).split("\n");
  assert.equal(lines[0], "https://real.example.com/path?q=1");
  assert.equal(lines[1], "/usr/bin:/bin");
  assert.equal(lines[2], "unset");
});

test("extractLastHttpUrl 从终端 ANSI 输出提取最近的有效链接并清理标点", () => {
  const viteOut = "\x1b[32m➜\x1b[0m  Local:   http://localhost:5173/\n\x1b[32m➜\x1b[0m  Network: http://192.168.1.23:5173/\x1b[K\n";
  assert.equal(extractLastHttpUrl(viteOut), "http://192.168.1.23:5173/");
  assert.equal(extractLastHttpUrl("访问 (https://example.com/a_b?x=1)。"), "https://example.com/a_b?x=1");
  assert.equal(extractLastHttpUrl("javascript:alert(1) 和 file:///tmp/a"), null);
  assert.equal(extractLastHttpUrl("plain text only"), null);
});

async function getFreePort() {
  const srv = createServer();
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;
  await new Promise((r) => srv.close(r));
  return port;
}

async function waitHealthy(base, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

test("HTTP 集成：/api/open-local-browser 请求头校验、URL 校验、真实拉起与并发防连点限流", async (t) => {
  const port = await getFreePort();
  const base = `http://127.0.0.1:${port}`;
  const temp = await mkdtemp(join(tmpdir(), "piweb-openlocal-http-"));
  const fakeOpen = join(temp, "fake-open.sh");
  const logFile = join(temp, "opened.log");
  await writeFile(fakeOpen, `#!/bin/sh\nprintf '%s\\n' "$1" >> ${JSON.stringify(logFile)}\n`, { mode: 0o755 });

  const child = spawn(process.execPath, ["server.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env,
      HOME: join(temp, "home"),
      PIWEB_PORT: String(port),
      PIWEB_HOST: "127.0.0.1",
      PIWEB_SESSIONS: join(temp, "sessions"),
      PI_CODING_AGENT_DIR: join(temp, "agent"),
      PIWEB_LOCAL_OPEN_BIN: fakeOpen,
    },
    stdio: "ignore",
  });
  t.after(async () => {
    child.kill("SIGKILL");
    await rm(temp, { recursive: true, force: true });
  });
  assert.ok(await waitHealthy(base), "server.mjs 应启动成功");

  const post = (body, headers = {}) =>
    fetch(`${base}/api/open-local-browser`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  // 1. 缺少自定义头（如跨站表单伪造）→ 403
  const noHeader = await post({ url: "https://example.com/" });
  assert.equal(noHeader.status, 403);

  // 2. 非 http(s) 链接 → 400
  const badScheme = await post({ url: "javascript:alert(1)" }, { "x-piweb-open-local": "1" });
  assert.equal(badScheme.status, 400);
  assert.equal((await badScheme.json()).code, "INVALID_URL");

  // 3. 并发突发 3 个合法请求（模拟快速连点）→ 1 个 200 拉起 + 其余 429 限流，不会连续弹一堆窗口
  const burst = await Promise.all([
    post({ url: "https://localhost.example.test:8443/cb?code=abc" }, { "x-piweb-open-local": "1" }),
    post({ url: "https://localhost.example.test:8443/cb2" }, { "x-piweb-open-local": "1" }),
    post({ url: "https://localhost.example.test:8443/cb3" }, { "x-piweb-open-local": "1" }),
  ]);
  const statuses = burst.map((r) => r.status).sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 429, 429], `并发突发应只有 1 次成功，实际: ${statuses}`);

  // 等被受理的那次脚本写完日志后，确认只写了一条 URL 且内容合法
  await new Promise((r) => setTimeout(r, 300));
  const loggedLines = (await readFile(logFile, "utf8")).trim().split("\n");
  assert.equal(loggedLines.length, 1, "本机只应打开一次浏览器");
  assert.match(loggedLines[0], /^https:\/\/localhost\.example\.test:8443\/cb/);
});
