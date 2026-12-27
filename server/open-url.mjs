// 远程浏览器打开转发：把本机命令（npm login / gh auth login / pi 登录等）要打开的 URL
// 通过 piweb 的 SSE 事件推送给已打开的 piweb 页面，由用户的浏览器打开。
import { chmod, mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const OPEN_URL_EVENT = "open_url";
const MAX_URL_LENGTH = 4096;
const SHIM_COMMANDS = ["open", "xdg-open", "piweb-open", "sensible-browser"];

/** 校验转发目标：只允许 http/https 外部链接 */
export function isValidExternalUrl(raw) {
  if (typeof raw !== "string") return false;
  const url = raw.trim();
  if (!url || url.length > MAX_URL_LENGTH) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(url)) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/** SSE 帧：open_url 事件 */
export function openUrlFrame(item) {
  return `event: ${OPEN_URL_EVENT}\ndata: ${JSON.stringify(item)}\n\n`;
}

/**
 * 待处理的打开链接请求：广播给当前在线页面，并保留最近一小段时间，
 * 供事件发出后才连上（或刷新重连）的页面补收。
 */
export function createOpenUrlRelay({ broadcast, now = () => Date.now(), pendingTtlMs = 60_000, maxPending = 16 } = {}) {
  const pending = [];
  let seq = 0;

  function prune(t = now()) {
    while (pending.length > 0 && t - pending[0].at > pendingTtlMs) pending.shift();
    if (pending.length > maxPending) pending.splice(0, pending.length - maxPending);
  }

  function publish(input = {}) {
    const url = typeof input.url === "string" ? input.url.trim() : "";
    if (!isValidExternalUrl(url)) throw new Error("invalid url");
    const item = {
      id: `${now().toString(36)}-${++seq}`,
      url,
      at: now(),
    };
    if (typeof input.cwd === "string" && input.cwd.trim()) item.cwd = input.cwd.trim();
    prune(item.at);
    pending.push(item);
    if (pending.length > maxPending) pending.shift();
    broadcast?.(item);
    return item;
  }

  function snapshot() {
    prune();
    return [...pending];
  }

  return { publish, snapshot };
}

function shQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/** 生成 shim 目录下的全部文件内容（纯函数，便于单测） */
export function buildBrowserShimFiles({ shimDir, nodePath }) {
  const scriptPath = join(shimDir, "piweb-open.cjs");
  const launcher = `#!/bin/sh\nexec ${shQuote(nodePath)} ${shQuote(scriptPath)} "$@"\n`;
  const files = {};

  for (const cmd of SHIM_COMMANDS) files[cmd] = launcher;

  files["piweb-open.cjs"] = `// piweb 浏览器拦截 shim：把本机命令要打开的 URL 转发给 piweb，由远程设备页面打开
const { spawnSync } = require("node:child_process");

const args = process.argv.slice(2);
const urls = args.filter((a) => /^https?:\\/\\//i.test(String(a)));

function fallbackOpen() {
  try {
    const override = process.env.PIWEB_OPEN_FALLBACK_BIN;
    if (override) {
      spawnSync(override, args, { stdio: "ignore", timeout: 5000 });
      return;
    }
    if (process.platform === "darwin") {
      spawnSync("/usr/bin/open", args, { stdio: "ignore", timeout: 5000 });
    } else if (process.platform === "linux") {
      spawnSync("/usr/bin/xdg-open", args, { stdio: "ignore", timeout: 5000 });
    }
  } catch {}
}

async function main() {
  if (urls.length === 0) {
    fallbackOpen();
    return;
  }
  const endpoint = process.env.PIWEB_OPEN_URL;
  const token = process.env.PIWEB_OPEN_TOKEN || "";
  let ok = false;
  if (endpoint) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", "x-piweb-open-token": token },
        body: JSON.stringify({ url: urls[0], cwd: process.cwd() }),
        signal: AbortSignal.timeout(2000),
      });
      ok = res.ok;
    } catch {}
  }
  if (!ok) fallbackOpen();
}

main().catch(() => fallbackOpen()).finally(() => process.exit(0));
`;

  // zsh 通过 ZDOTDIR 加载包装后的启动文件：先 source 用户原配置，再把 shim 前置到 PATH。
  // 必须无条件前置（不能只在 PATH 中不存在 shimDir 时前置）：path_helper 会把已存在的 shimDir
  // 挪到 PATH 末尾，若判断「已存在」就跳过，/usr/bin/open 会排在 shim 前面。
  // 保持 ZDOTDIR 指向 shim 目录，嵌套启动的 zsh login shell 也能继续生效。
  const pathSnippet = `export PATH=${shQuote(shimDir)}:"$PATH"`;
  for (const rcName of [".zshenv", ".zprofile", ".zshrc", ".zlogin"]) {
    // /etc/zshrc 在 $ZDOTDIR/.zshrc 之前运行且用 ZDOTDIR 拼 HISTFILE，这里把 HISTFILE 指回用户目录
    const histFix =
      rcName === ".zshrc"
        ? `if [[ -z "$HISTFILE" || "$HISTFILE" == "$ZDOTDIR"/* ]]; then HISTFILE="\${PIWEB_ORIG_ZDOTDIR:-$HOME}/.zsh_history"; fi\n`
        : "";
    // 防御嵌套环境：PIWEB_ORIG_ZDOTDIR 绝不允许指向 shim 自身目录，否则 source 会自递归
    files[`zsh/${rcName}`] = `# piweb browser shim: 加载用户原 zsh 配置后，把浏览器拦截 shim 前置到 PATH
__piweb_shim_zdotdir="$ZDOTDIR"
if [[ -n "$PIWEB_ORIG_ZDOTDIR" && "$PIWEB_ORIG_ZDOTDIR" != "$__piweb_shim_zdotdir" && "$PIWEB_ORIG_ZDOTDIR" != */piweb/browser-shim/zsh ]]; then
  ZDOTDIR="$PIWEB_ORIG_ZDOTDIR"
  [[ -r "$ZDOTDIR/${rcName}" ]] && source "$ZDOTDIR/${rcName}"
fi
ZDOTDIR="$__piweb_shim_zdotdir"
unset __piweb_shim_zdotdir
${histFix}${pathSnippet}
`;
  }

  return files;
}

/**
 * 把 shim 文件原子写入磁盘（临时文件 + rename，避免多实例并发重写时读到半文件），返回目录路径。
 * 注意：文件内容不含任何进程专属端口/token（端点与 token 运行时只从子进程继承的 env 读取），
 * 保证同一用户下多个 piweb 实例写出的 shim 内容完全一致，不会互相污染。
 */
export async function ensureBrowserShim({ shimDir, nodePath }) {
  const files = buildBrowserShimFiles({ shimDir, nodePath });
  await mkdir(join(shimDir, "zsh"), { recursive: true, mode: 0o755 });
  let counter = 0;
  for (const [rel, content] of Object.entries(files)) {
    const file = join(shimDir, rel);
    const mode = rel === "piweb-open.cjs" ? 0o644 : 0o755;
    const tmp = join(shimDir, `.tmp-${process.pid}-${++counter}-${Date.now()}`);
    try {
      await writeFile(tmp, content, { encoding: "utf8", mode });
      await chmod(tmp, mode);
      await rename(tmp, file);
    } catch (e) {
      await unlink(tmp).catch(() => {});
      throw e;
    }
  }
  return shimDir;
}

/**
 * 计算注入给子进程的环境变量（PTY 终端、pi RPC 子进程都会继承）：
 * - PATH 前置 shim 目录，覆盖直接调用 open / xdg-open 的命令；
 * - BROWSER 与 npm_config_browser 指向 shim，覆盖读取这些变量的工具；
 * - zsh 用 ZDOTDIR 包装启动文件，保证 PATH 被重排后 shim 仍在最前。
 */
export function applyBrowserShimEnv(baseEnv, { shimDir, endpoint, token, shellBin, platform = process.platform, homeDir } = {}) {
  const env = { ...baseEnv };
  if (platform === "win32") return env;
  const pathKey =
    Object.prototype.hasOwnProperty.call(env, "PATH") || !Object.prototype.hasOwnProperty.call(env, "Path")
      ? "PATH"
      : "Path";
  // 嵌套启动 piweb 时剔除旧 shim 路径再前置当前 shim
  const currentParts = String(env[pathKey] ?? "")
    .split(":")
    .filter((p) => p && p !== shimDir && !p.endsWith("/piweb/browser-shim"));
  env[pathKey] = [shimDir, ...currentParts].join(":");
  env.BROWSER = join(shimDir, "piweb-open");
  env.PIWEB_OPEN_URL = endpoint;
  env.PIWEB_OPEN_TOKEN = token;
  if (!env.npm_config_browser || env.npm_config_browser.endsWith("/piweb-open")) {
    env.npm_config_browser = join(shimDir, "piweb-open");
  }
  const shellName = String(shellBin ?? env.SHELL ?? "").split(/[\\/]/).pop();
  if (shellName === "zsh") {
    // 关键防御：继承来的 ZDOTDIR / PIWEB_ORIG_ZDOTDIR 可能指向 shim 目录自身（嵌套 piweb），
    // 绝不可当作用户原 ZDOTDIR（否则 wrapper 会 source 自己造成无限递归）。
    const shimZdotdir = join(shimDir, "zsh");
    const looksLikeShim = (v) => typeof v === "string" && (v === shimZdotdir || v.endsWith("/piweb/browser-shim/zsh"));
    const candidate = env.ZDOTDIR && !looksLikeShim(env.ZDOTDIR) ? env.ZDOTDIR : undefined;
    env.PIWEB_ORIG_ZDOTDIR = candidate || env.HOME || homeDir || "";
    env.ZDOTDIR = shimZdotdir;
  }
  return env;
}
