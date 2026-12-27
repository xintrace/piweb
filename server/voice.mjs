/**
 * 本机语音转写服务（基于 whisper.cpp）。
 * 浏览器 Web Speech API 在 Chrome 下依赖 Google 服务器，国内网络不可用时会报 network；
 * 这里改为前端录 PCM WAV 上传，本机调用 whisper 离线转写。
 * 优先使用常驻 whisper-server（模型只加载一次，支持边说边转写）；不可用时回退 whisper-cli。
 */
import { spawn as nodeSpawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createConnection, createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";

/** 单次上传音频上限：16kHz 单声道 16bit 约 32KB/s，25MB 约 13 分钟 */
export const VOICE_MAX_BYTES = 25 * 1024 * 1024;

/** 中文识别初始提示：强制输出简体，避免 whisper 随机给出繁体 */
const ZH_PROMPT = "以下是普通话的句子，使用简体中文。";

export class VoiceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "VoiceError";
    this.code = code;
  }
}

const CLI_NAMES = ["whisper-cli", "whisper-cpp"];

/** 按优先级排列的模型文件名（从大到小；同目录有多个时取更准的） */
const MODEL_PREFERENCE = [
  "ggml-large-v3-turbo-q5_0.bin",
  "ggml-large-v3-turbo.bin",
  "ggml-large-v3.bin",
  "ggml-medium.bin",
  "ggml-small.bin",
  "ggml-base.bin",
  "ggml-tiny.bin",
];

const SUPPORTED_LANGS = new Set([
  "zh",
  "en",
  "ja",
  "ko",
  "fr",
  "de",
  "es",
  "ru",
  "pt",
  "it",
  "auto",
]);

/** 把浏览器语言码（zh-CN/en-US）归一化为 whisper 的 -l 参数 */
export function normalizeVoiceLang(raw) {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/_/g, "-");
  if (!s || s === "auto") return "auto";
  const base = s.split("-")[0];
  if (base === "cmn" || base === "yue" || base === "zh") return "zh";
  return SUPPORTED_LANGS.has(base) ? base : "auto";
}

/** whisper 输出的多行文本拼接：中文行直接相连，英文行之间补空格 */
export function joinTranscriptLines(text) {
  const parts = String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  let out = "";
  for (const part of parts) {
    if (!out) {
      out = part;
      continue;
    }
    const needsSpace = /[A-Za-z0-9.,!?;:]$/.test(out) && /^[A-Za-z0-9]/.test(part);
    out += needsSpace ? ` ${part}` : part;
  }
  return out;
}

/** 校验是否为 RIFF/WAVE 头 */
export function isWavBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44) return false;
  return buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE";
}

/** 从 WAV 头估算时长（秒），解析失败时返回 0 */
export function wavDurationSeconds(buf) {
  if (!isWavBuffer(buf)) return 0;
  const byteRate = buf.readUInt32LE(28);
  const dataSize = buf.readUInt32LE(40);
  if (!(byteRate > 0) || !(dataSize > 0)) return 0;
  return dataSize / byteRate;
}

function pathDirs(env) {
  return [
    ...String(env.PATH ?? "")
      .split(delimiter)
      .filter(Boolean),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
  ];
}

export function findWhisperCli({ env = process.env, exists = existsSync } = {}) {
  const explicit = String(env.PIWEB_WHISPER_CLI ?? "").trim();
  if (explicit && exists(explicit)) return explicit;
  for (const dir of pathDirs(env)) {
    for (const name of CLI_NAMES) {
      const candidate = join(dir, name);
      if (exists(candidate)) return candidate;
    }
  }
  return null;
}

/** 查找常驻 whisper-server；显式设置 PIWEB_WHISPER_SERVER 但不存在时视为禁用（不回退搜索） */
export function findWhisperServer({ env = process.env, exists = existsSync } = {}) {
  const explicit = String(env.PIWEB_WHISPER_SERVER ?? "").trim();
  if (explicit) return exists(explicit) ? explicit : null;
  for (const dir of pathDirs(env)) {
    const candidate = join(dir, "whisper-server");
    if (exists(candidate)) return candidate;
  }
  return null;
}

export function findWhisperModel({
  env = process.env,
  home = homedir(),
  exists = existsSync,
  readdir = readdirSync,
} = {}) {
  const explicit = String(env.PIWEB_WHISPER_MODEL ?? "").trim();
  if (explicit && exists(explicit)) return { path: explicit, name: basename(explicit) };
  const dirs = [
    String(env.PIWEB_WHISPER_MODEL_DIR ?? "").trim(),
    join(home, ".cache/piweb/whisper"),
    join(home, ".cache/whisper"),
    join(home, ".local/share/piweb/whisper"),
  ].filter(Boolean);
  for (const dir of dirs) {
    for (const name of MODEL_PREFERENCE) {
      const candidate = join(dir, name);
      if (exists(candidate)) return { path: candidate, name };
    }
  }
  // 兜底：目录里任意 ggml-*.bin
  for (const dir of dirs) {
    let files = [];
    try {
      files = readdir(dir);
    } catch {
      continue;
    }
    const match = files
      .filter((f) => /^ggml-.*\.bin$/.test(f))
      .sort()
      .pop();
    if (match) return { path: join(dir, match), name: match };
  }
  return null;
}

/** 向系统申请一个本地空闲端口 */
function getFreePort() {
  return new Promise((resolvePromise, reject) => {
    const probe = createServer();
    probe.unref();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const addr = probe.address();
      const port = addr && typeof addr === "object" ? addr.port : 0;
      probe.close(() => (port ? resolvePromise(port) : reject(new Error("no free port"))));
    });
  });
}

function probePort(port, timeoutMs = 800) {
  return new Promise((resolvePromise) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const done = (ok) => {
      socket.removeAllListeners();
      socket.destroy();
      resolvePromise(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.on("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

/** 创建语音转写服务；所有转写串行排队，避免同时加载多份模型占满内存 */
export function createVoiceService(options = {}) {
  const env = options.env ?? process.env;
  const home = options.home ?? homedir();
  const exists = options.exists ?? existsSync;
  const readdir = options.readdir ?? readdirSync;
  const spawn = options.spawn ?? nodeSpawn;
  const tempRoot = options.tempRoot ?? tmpdir();
  const fetchImpl = options.fetchImpl ?? fetch;
  const allocPort = options.getPort ?? getFreePort;
  const serverIdleMs = options.serverIdleMs ?? 60000;

  let chain = Promise.resolve();

  // 常驻 whisper-server 状态
  let serverState = null; // { proc, port, ready, lastError }
  let serverIdleTimer = null;

  function resolve() {
    const cli = findWhisperCli({ env, exists });
    const model = findWhisperModel({ env, home, exists, readdir });
    return {
      available: Boolean(cli && model),
      cli: cli ?? null,
      model: model?.path ?? null,
      modelName: model?.name ?? null,
    };
  }

  function status() {
    const engine = resolve();
    return {
      available: engine.available,
      engine: engine.available ? "whisper-cli" : null,
      model: engine.modelName,
    };
  }

  function clearIdleTimer() {
    if (serverIdleTimer !== null) {
      clearTimeout(serverIdleTimer);
      serverIdleTimer = null;
    }
  }

  function killServerProcess(proc) {
    if (!proc || proc.exitCode !== null) return;
    try {
      proc.kill("SIGKILL");
    } catch {
      // 忽略 kill 失败
    }
  }

  function stopServer() {
    clearIdleTimer();
    const state = serverState;
    serverState = null;
    if (state) {
      killServerProcess(state.proc);
      state.proc = null;
    }
  }

  function scheduleIdleStop() {
    clearIdleTimer();
    if (serverIdleMs <= 0) return;
    serverIdleTimer = setTimeout(() => {
      serverIdleTimer = null;
      stopServer();
    }, serverIdleMs);
    // 不阻止进程退出
    serverIdleTimer.unref?.();
  }

  /** 启动常驻 whisper-server 并等待端口就绪；失败时返回 null 以便回退 whisper-cli */
  async function startWhisperServer(engine) {
    const serverCli = findWhisperServer({ env, exists });
    if (!serverCli) return null;
    let port;
    try {
      port = await allocPort();
    } catch {
      return null;
    }
    let proc;
    try {
      proc = spawn(serverCli, ["-m", engine.model, "--host", "127.0.0.1", "--port", String(port), "-nt"], {
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      return null;
    }
    let stderr = "";
    proc.stderr?.on("data", (chunk) => {
      if (stderr.length < 2000) stderr += chunk;
    });
    const state = { proc, port, lastError: "", stderr: () => stderr };
    proc.on("exit", () => {
      if (serverState === state) {
        serverState = null;
        clearIdleTimer();
      }
    });
    // 等待端口就绪（首次启动要加载模型，给较长超时）
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      if (proc.exitCode !== null) return null;
      if (await probePort(port)) {
        serverState = state;
        return state;
      }
      await sleep(150);
    }
    killServerProcess(proc);
    return null;
  }

  async function ensureServer(engine) {
    if (serverState && serverState.proc && serverState.proc.exitCode === null) return serverState;
    if (serverState) stopServer();
    return startWhisperServer(engine);
  }

  async function serverInference(state, buffer, lang, timeoutMs) {
    const form = new FormData();
    form.append("file", new Blob([buffer], { type: "audio/wav" }), "audio.wav");
    form.append("language", lang);
    form.append("response_format", "json");
    form.append("temperature", "0.0");
    if (lang === "zh") form.append("prompt", ZH_PROMPT);
    const res = await fetchImpl(`http://127.0.0.1:${state.port}/inference`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`whisper-server HTTP ${res.status}`);
    const data = await res.json();
    return joinTranscriptLines(data?.text ?? "");
  }

  function runWhisperCli(engine, wavPath, lang, timeoutMs) {
    return new Promise((resolvePromise, reject) => {
      let stdout = "";
      let stderr = "";
      let settled = false;
      // 中文加简体提示，避免 whisper 随机输出繁体
      const promptArgs = lang === "zh" ? ["--prompt", ZH_PROMPT] : [];
      const args = ["-m", engine.model, "-f", wavPath, "-l", lang, "-nt", "-np", ...promptArgs];
      let child;
      try {
        child = spawn(engine.cli, args, { stdio: ["ignore", "pipe", "pipe"] });
      } catch (e) {
        reject(new VoiceError("failed", `无法启动 whisper-cli：${e?.message ?? e}`));
        return;
      }
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          child.kill("SIGKILL");
        } catch {
          // 忽略 kill 失败
        }
        reject(new VoiceError("timeout", "语音识别超时，请缩短录音后重试"));
      }, timeoutMs);
      child.stdout?.on("data", (chunk) => {
        stdout += chunk;
      });
      child.stderr?.on("data", (chunk) => {
        if (stderr.length < 4000) stderr += chunk;
      });
      child.on("error", (e) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new VoiceError("failed", `无法启动 whisper-cli：${e?.message ?? e}`));
      });
      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0) {
          resolvePromise(joinTranscriptLines(stdout));
          return;
        }
        const tail = stderr.trim().split(/\r?\n/).slice(-2).join(" ");
        reject(new VoiceError("failed", tail || `whisper-cli 退出码 ${code}`));
      });
    });
  }

  async function transcribe({ buffer, lang, timeoutMs } = {}) {
    const engine = resolve();
    if (!engine.available) {
      throw new VoiceError("unavailable", "本机未配置语音识别引擎（需要 whisper-cli 与 ggml 模型）");
    }
    if (!isWavBuffer(buffer)) {
      throw new VoiceError("bad-audio", "音频格式无效，需要 16kHz 单声道 WAV");
    }
    const normalizedLang = normalizeVoiceLang(lang);
    const duration = wavDurationSeconds(buffer);
    const effectiveTimeout = timeoutMs ?? Math.min(120000, Math.max(20000, Math.round(duration * 2000) + 15000));
    const task = async () => {
      // 优先常驻 whisper-server（流式刷新快）；失败时回退单次 whisper-cli
      let text;
      const server = await ensureServer(engine);
      if (server) {
        try {
          text = await serverInference(server, buffer, normalizedLang, effectiveTimeout);
          scheduleIdleStop();
          return { text, engine: "whisper-cli", model: engine.modelName };
        } catch {
          // 常驻服务异常：销毁后回退命令行
          stopServer();
        }
      }
      const dir = await mkdtemp(join(tempRoot, "piweb-voice-"));
      const wavPath = join(dir, "audio.wav");
      try {
        await writeFile(wavPath, buffer);
        text = await runWhisperCli(engine, wavPath, normalizedLang, effectiveTimeout);
        return { text, engine: "whisper-cli", model: engine.modelName };
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    };
    const next = chain.then(task, task);
    chain = next.catch(() => {});
    return next;
  }

  function dispose() {
    stopServer();
  }

  return { status, transcribe, resolve, dispose };
}
