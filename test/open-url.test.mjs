import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";

import {
  OPEN_URL_EVENT,
  applyBrowserShimEnv,
  createOpenUrlRelay,
  ensureBrowserShim,
  isValidExternalUrl,
  openUrlFrame,
} from "../server/open-url.mjs";
import {
  createOpenUrlDeduper,
  isAllowedOpenUrl,
  shortenOpenUrl,
} from "../src/openUrlPrompt.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function execFileAsync(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { ...opts });
    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (d) => { stdout += d; });
    child.stderr?.on("data", (d) => { stderr += d; });
    child.on("error", (err) => resolve({ code: -1, stdout, stderr: stderr + String(err?.message ?? err) }));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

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

test("isValidExternalUrl / isAllowedOpenUrl 只放行 http/https", () => {
  assert.equal(isValidExternalUrl("https://www.npmjs.com/login?next=/"), true);
  assert.equal(isValidExternalUrl("http://localhost:8080/callback?code=1"), true);
  assert.equal(isValidExternalUrl("  https://example.com/a  "), true);
  for (const bad of ["", "   ", "javascript:alert(1)", "file:///etc/passwd", "ftp://x.test/a", "notaurl", "https://a.test/\nX", 123, null, undefined, `https://a.test/${"x".repeat(5000)}`]) {
    assert.equal(isValidExternalUrl(bad), false, `should reject: ${String(bad)}`);
  }
  assert.equal(isAllowedOpenUrl("https://example.com/"), true);
  assert.equal(isAllowedOpenUrl("javascript:alert(1)"), false);
});

test("openUrlFrame 与 createOpenUrlRelay 广播、TTL 过期与上限", () => {
  let clock = 1000;
  const frames = [];
  const relay = createOpenUrlRelay({ broadcast: (item) => frames.push(item), now: () => clock, pendingTtlMs: 1000, maxPending: 3 });

  const a = relay.publish({ url: "https://example.com/1", cwd: "/tmp/proj" });
  assert.equal(a.url, "https://example.com/1");
  assert.equal(a.cwd, "/tmp/proj");
  assert.equal(frames.length, 1);
  assert.equal(openUrlFrame(a), `event: ${OPEN_URL_EVENT}\ndata: ${JSON.stringify(a)}\n\n`);

  assert.throws(() => relay.publish({ url: "javascript:1" }), /invalid url/);

  clock = 2500; // 第一条已超过 1s TTL
  relay.publish({ url: "https://example.com/2" });
  assert.deepEqual(relay.snapshot().map((x) => x.url), ["https://example.com/2"]);

  relay.publish({ url: "https://example.com/3" });
  relay.publish({ url: "https://example.com/4" });
  relay.publish({ url: "https://example.com/5" }); // 超过 maxPending=3 丢弃最老
  assert.deepEqual(relay.snapshot().map((x) => x.url), ["https://example.com/3", "https://example.com/4", "https://example.com/5"]);
});

test("applyBrowserShimEnv 注入 PATH/BROWSER/npm_config_browser 与 zsh ZDOTDIR", () => {
  const base = { PATH: "/usr/bin:/bin", HOME: "/Users/test", SHELL: "/bin/zsh" };
  const env = applyBrowserShimEnv(base, {
    shimDir: "/shim",
    endpoint: "http://127.0.0.1:30142/api/open-url",
    token: "tok123",
  });
  assert.equal(env.PATH, "/shim:/usr/bin:/bin");
  assert.equal(env.BROWSER, "/shim/piweb-open");
  assert.equal(env.npm_config_browser, "/shim/piweb-open");
  assert.equal(env.PIWEB_OPEN_TOKEN, "tok123");
  assert.equal(env.PIWEB_ORIG_ZDOTDIR, "/Users/test");
  assert.equal(env.ZDOTDIR, "/shim/zsh");

  // 用户已有 npm_config_browser 时不覆盖；Windows 不注入
  const custom = applyBrowserShimEnv({ PATH: "/bin", npm_config_browser: "firefox" }, { shimDir: "/s", endpoint: "e", token: "t" });
  assert.equal(custom.npm_config_browser, "firefox");
  assert.equal(applyBrowserShimEnv({ Path: "C:\\bin" }, { shimDir: "s", platform: "win32" }).Path, "C:\\bin");
});

test("openUrlPrompt 去重、URL 缩短与安全校验", () => {
  let clock = 0;
  const dedup = createOpenUrlDeduper({ ttlMs: 100, now: () => clock });
  assert.equal(dedup.seen("a"), true);
  assert.equal(dedup.seen("a"), false);
  clock = 200;
  assert.equal(dedup.seen("a"), true, "超过 TTL 后允许再次展示");

  const longUrl = "https://github.com/login/oauth/authorize?client_id=abc&redirect_uri=https%3A%2F%2Fexample.com%2Fcb&scope=repo&state=1234567890abcdef";
  const short = shortenOpenUrl(longUrl, 60);
  assert.equal(short.length, 60);
  assert.ok(short.includes("…"));
  assert.equal(shortenOpenUrl("https://a.test/x", 60), "https://a.test/x");
});

test("嵌套环境防御：在已被 shim 注入的 shell 里再跑 piweb，不会 source 自递归且 open 仍指向 shim", async (t) => {
  if (process.platform === "win32") return t.skip("非 Windows 场景");
  const temp = await mkdtemp(join(tmpdir(), "piweb-shim-nested-"));
  t.after(async () => { await rm(temp, { recursive: true, force: true }); });
  const realHome = join(temp, "real-home");
  await mkdir(realHome, { recursive: true });
  await writeFile(join(realHome, ".zshrc"), 'export USER_NESTED_RC=loaded\n');

  const outerShim = join(temp, "outer-cache", ".cache", "piweb", "browser-shim") + "/zsh";
  const innerShim = join(temp, "inner-shim");
  // 模拟父进程终端已经是某个 shim 包装后的 zsh：ZDOTDIR 指向 shim 自身目录
  const pollutedBase = {
    HOME: realHome,
    PATH: `${outerShim}:/usr/bin:/bin`,
    ZDOTDIR: outerShim,
    PIWEB_ORIG_ZDOTDIR: realHome,
  };
  // 更恶劣的情况：连 PIWEB_ORIG_ZDOTDIR 也已经被污染成 shim 目录
  const badlyPolluted = { ...pollutedBase, PIWEB_ORIG_ZDOTDIR: outerShim };

  for (const [idx, baseEnv] of [pollutedBase, badlyPolluted].entries()) {
    const endpoint = `http://127.0.0.1:1/api/open-url?case=${idx}`;
    await ensureBrowserShim({ shimDir: innerShim, nodePath: process.execPath, endpoint });
    const env = applyBrowserShimEnv(baseEnv, { shimDir: innerShim, endpoint, token: "t", shellBin: "/bin/zsh" });
    assert.equal(env.PIWEB_ORIG_ZDOTDIR, realHome, "污染的原 ZDOTDIR 不应指向 shim 目录");

    const run = await execFileAsync("/bin/zsh", ["-l", "-i", "-c", "echo RC=$USER_NESTED_RC; command -v open; echo PATH=$PATH"], { cwd: temp, env });
    assert.equal(run.code, 0, run.stderr);
    assert.ok(!run.stderr.includes("recursion") && !run.stderr.includes("job table"), `不应出现自递归: ${run.stderr}`);
    assert.match(run.stdout, /RC=loaded/, "用户原 .zshrc 仍应被加载");
    assert.ok(run.stdout.includes(`${innerShim}/open`), `内层 shim 应生效: ${run.stdout}`);
  }
});

test("shim 脚本实测：zsh login shell 即使 PATH 被重排也能拦截 open，失败时走回退程序", async (t) => {
  if (process.platform === "win32") return t.skip("非 Windows 场景");

  const temp = await mkdtemp(join(tmpdir(), "piweb-shim-test-"));
  t.after(async () => { await rm(temp, { recursive: true, force: true }); });

  const shimDir = join(temp, "shim");
  const origZdotdir = join(temp, "zdotdir");
  await mkdir(origZdotdir, { recursive: true });
  // 模拟用户 .zprofile / .zshrc 把 PATH 硬重置为系统目录，shim 必须仍然排在最前
  await writeFile(join(origZdotdir, ".zprofile"), 'export PATH="/usr/bin:/bin"\nexport USER_RC_LOADED=1\n');
  await writeFile(join(origZdotdir, ".zshrc"), 'export PATH="/usr/bin:/bin"\nexport USER_ZSHRC_LOADED=1\n');

  const received = [];
  let serverShouldFail = false;
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      if (req.url !== "/api/open-url") { res.writeHead(404); res.end(); return; }
      received.push({ body: JSON.parse(raw || "{}"), token: req.headers["x-piweb-open-token"] });
      res.writeHead(serverShouldFail ? 500 : 200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: !serverShouldFail }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const port = server.address().port;
  const endpoint = `http://127.0.0.1:${port}/api/open-url`;

  await ensureBrowserShim({ shimDir, nodePath: process.execPath, endpoint });
  // 记录回退调用，绝不触发真实浏览器
  const fallbackLog = join(temp, "fallback.log");
  const fallbackScript = join(temp, "fake-open");
  await writeFile(fallbackScript, `#!/bin/sh\nprintf '%s\\n' "$@" >> ${JSON.stringify(fallbackLog)}\n`, { mode: 0o755 });

  const env = applyBrowserShimEnv(
    { ...process.env, HOME: origZdotdir, ZDOTDIR: undefined, PATH: "/usr/bin:/bin" },
    { shimDir, endpoint, token: "secret-token", shellBin: "/bin/zsh", homeDir: origZdotdir },
  );
  env.PIWEB_OPEN_TOKEN = "secret-token";
  env.PIWEB_OPEN_FALLBACK_BIN = fallbackScript;

  const script = [
    "echo ZSHRC=$USER_ZSHRC_LOADED RC=$USER_RC_LOADED",
    "echo OPEN=$(command -v open)",
    "open 'https://www.npmjs.com/login?ticket=abc123&foo=1'",
  ].join("\n");
  const run = await execFileAsync("/bin/zsh", ["-l", "-i", "-c", script], { cwd: temp, env });
  assert.equal(run.code, 0, `zsh failed: ${run.stderr}`);
  assert.match(run.stdout, /ZSHRC=1 RC=1/, "用户的 .zprofile/.zshrc 应正常加载");
  assert.match(run.stdout, new RegExp(`OPEN=${shimDir}/open`), `shim 必须在 PATH 最前，实际输出: ${run.stdout}`);
  assert.equal(received.length, 1, "open 应上报到本地测试端点而不是打开本机浏览器");
  assert.equal(received[0].body.url, "https://www.npmjs.com/login?ticket=abc123&foo=1");
  assert.equal(received[0].body.cwd, await realpath(temp));
  assert.equal(received[0].token, "secret-token");
  await assert.rejects(readFile(fallbackLog, "utf8"), /ENOENT/);

  // npm_config_browser 调用方式（npm openUrl 用 shell 执行 "$browser" <url>）
  received.length = 0;
  const npmRun = await execFileAsync("/bin/sh", ["-c", '"$npm_config_browser" "https://npm.example.test/verify"'], { env });
  assert.equal(npmRun.code, 0, npmRun.stderr);
  assert.equal(received.length, 1);
  assert.equal(received[0].body.url, "https://npm.example.test/verify");

  // 服务端返回 500 时回退到本机回退程序
  received.length = 0;
  serverShouldFail = true;
  const failRun = await execFileAsync("/bin/sh", ["-c", `"${shimDir}/open" "https://fallback.example.test/page"`], { env });
  assert.equal(failRun.code, 0);
  assert.equal(received.length, 1);
  assert.equal((await readFile(fallbackLog, "utf8")).trim(), "https://fallback.example.test/page");
});

test("端到端：server.mjs 的 PTY 终端里执行 open，远程页面通过 SSE 收到链接（含补发与鉴权）", async (t) => {
  if (process.platform === "win32") return t.skip("非 Windows 场景");
  if (!process.platform.startsWith("darwin") && !process.env.SHELL?.includes("zsh")) {
    // Linux 下确保 SHELL 为 zsh 才测 ZDOTDIR 路径；无 zsh 时仍能测 PATH 前置（不带 -l 重排）
  }

  const port = await getFreePort();
  const base = `http://127.0.0.1:${port}`;
  const temp = await mkdtemp(join(tmpdir(), "piweb-openurl-e2e-"));
  const fakeHome = join(temp, "home");
  await mkdir(fakeHome, { recursive: true });
  // 用户常见的 .zshrc：在已有 PATH 后追加目录（配合 /etc/zprofile 的 path_helper 把 shim 挤到 PATH 中间/末尾）
  await writeFile(join(fakeHome, ".zshrc"), 'export PATH="$PATH:/custom/user-extra/bin"\n');

  const child = spawn(process.execPath, ["server.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env,
      HOME: fakeHome,
      ZDOTDIR: "",
      PIWEB_ORIG_ZDOTDIR: "",
      SHELL: "/bin/zsh",
      PIWEB_PORT: String(port),
      PIWEB_HOST: "127.0.0.1",
      PIWEB_SESSIONS: join(temp, "sessions"),
      PI_CODING_AGENT_DIR: join(temp, "agent"),
    },
    stdio: "ignore",
  });
  t.after(async () => {
    child.kill("SIGKILL");
    await rm(temp, { recursive: true, force: true });
  });
  assert.ok(await waitHealthy(base), "server.mjs 应启动成功");

  // 1. 无 token / 错误 token 调用 /api/open-url 返回 403
  const forbidden = await fetch(`${base}/api/open-url`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: "https://evil.example.com/" }),
  });
  assert.equal(forbidden.status, 403);

  // 2. 先通过终端执行一次 open（此时还没有 SSE 客户端在线），稍后连上 SSE 时应收到补发
  const openEvents = [];
  const sseAbort = new AbortController();
  t.after(() => sseAbort.abort());

  async function connectSse(onFrame) {
    const res = await fetch(`${base}/api/events`, { signal: sseAbort.signal });
    assert.equal(res.status, 200);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    (async () => {
      let buf = "";
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buf.indexOf("\n\n")) !== -1) {
            const chunk = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            if (chunk.includes(`event: ${OPEN_URL_EVENT}\n`)) {
              const dataLine = chunk.split("\n").find((l) => l.startsWith("data: "));
              if (dataLine) onFrame(JSON.parse(dataLine.slice(6)));
            }
          }
        }
      } catch {}
    })();
  }

  // 先建 PTY 连接跑命令
  const origin = base;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/terminal?cwd=${encodeURIComponent(temp)}`, {
    headers: { Origin: origin },
  });
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  t.after(() => { try { ws.close(); } catch {} });

  let termOut = "";
  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(String(raw));
      if (msg.type === "data") termOut += msg.data;
    } catch {}
  });
  // 拉宽终端避免回显折行把标记拆开，并等待 shell 启动文件加载完成
  ws.send(JSON.stringify({ type: "resize", cols: 200, rows: 50 }));
  await new Promise((r) => setTimeout(r, 1200));

  function stripEsc(s) {
    // eslint-disable-next-line no-control-regex
    return s.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "").replace(/\r/g, "");
  }

  function sendAndWait(command, marker, timeoutMs = 8000) {
    termOut = "";
    ws.send(JSON.stringify({ type: "input", data: `${command}; echo ${marker}_$?\n` }));
    return new Promise((resolve, reject) => {
      const clean = () => stripEsc(termOut);
      const timer = setTimeout(() => reject(new Error(`等待终端输出超时: ${command}\n已收到: ${clean()}`)), timeoutMs);
      const poll = setInterval(() => {
        // 必须匹配真实退出码数字，避免匹配到回显命令里的字面量 "$?" 而提前返回
        if (new RegExp(`${marker}_\\d+`).test(clean())) {
          clearTimeout(timer);
          clearInterval(poll);
          resolve(clean());
        }
      }, 50);
    });
  }

  // 在 PTY 里确认 shim 未被 .zshrc 的 PATH 重置冲掉，并执行 open（尚无 SSE 客户端）
  await sendAndWait("command -v open", "MARK_WHERE");
  const expectedShimOpen = join(fakeHome, ".cache/piweb/browser-shim/open");
  assert.ok(termOut.includes(expectedShimOpen), `PTY 内 open 应指向 shim，实际: ${termOut}`);

  await sendAndWait("open 'https://replay.example.com/from-terminal?x=1'", "MARK_OPEN1");
  await new Promise((r) => setTimeout(r, 400));

  // 3. 连上 SSE 客户端：应收到补发的 open_url，再执行第二次 open 应实时收到
  await connectSse((ev) => openEvents.push(ev));
  const start = Date.now();
  while (openEvents.length === 0 && Date.now() - start < 5000) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(openEvents.some((e) => e.url === "https://replay.example.com/from-terminal?x=1"), `应收到补发事件，实际: ${JSON.stringify(openEvents)}`);

  await sendAndWait("open 'https://live.example.com/auth?ticket=xyz'", "MARK_OPEN2");
  const liveStart = Date.now();
  while (!openEvents.some((e) => e.url === "https://live.example.com/auth?ticket=xyz") && Date.now() - liveStart < 5000) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(openEvents.some((e) => e.url === "https://live.example.com/auth?ticket=xyz"), `应收到实时事件，实际: ${JSON.stringify(openEvents)}`);

  // 4. 在 PTY 内用正确 token POST 非 http(s) URL，服务端应拒绝 400
  const nodeBin = JSON.stringify(process.execPath);
  const badUrlOut = await sendAndWait(
    `${nodeBin} -e 'fetch("http://127.0.0.1:${port}/api/open-url",{method:"POST",headers:{"content-type":"application/json","x-piweb-open-token":process.env.PIWEB_OPEN_TOKEN},body:JSON.stringify({url:"javascript:alert(1)"})}).then(r=>{console.log("BADSTATUS="+r.status)})'`,
    "MARK_BAD",
  );
  assert.ok(badUrlOut.includes("BADSTATUS=400"), `javascript: URL 应被拒绝，实际: ${badUrlOut}`);
});
