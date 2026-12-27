import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createVoiceService,
  findWhisperCli,
  findWhisperModel,
  findWhisperServer,
  isWavBuffer,
  joinTranscriptLines,
  normalizeVoiceLang,
  VoiceError,
  VOICE_MAX_BYTES,
  wavDurationSeconds,
} from "../server/voice.mjs";

function makeWav(seconds = 1, sampleRate = 16000) {
  const frames = sampleRate * seconds;
  const buf = Buffer.alloc(44 + frames * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + frames * 2, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(frames * 2, 40);
  return buf;
}

test("voice lang: 浏览器语言码归一化为 whisper 参数", () => {
  assert.equal(normalizeVoiceLang("zh-CN"), "zh");
  assert.equal(normalizeVoiceLang("zh_TW"), "zh");
  assert.equal(normalizeVoiceLang("cmn-Hans-CN"), "zh");
  assert.equal(normalizeVoiceLang("en-US"), "en");
  assert.equal(normalizeVoiceLang("ja-JP"), "ja");
  assert.equal(normalizeVoiceLang("auto"), "auto");
  assert.equal(normalizeVoiceLang(""), "auto");
  assert.equal(normalizeVoiceLang(null), "auto");
  assert.equal(normalizeVoiceLang("xx-YY"), "auto");
});

test("voice transcript: 多行拼接中英文规则", () => {
  assert.equal(joinTranscriptLines("你好，世界\n"), "你好，世界");
  assert.equal(joinTranscriptLines("你好\n世界"), "你好世界");
  assert.equal(joinTranscriptLines("hello\nworld"), "hello world");
  assert.equal(joinTranscriptLines("  hello.\n  world  "), "hello. world");
  assert.equal(joinTranscriptLines("\n\n"), "");
  assert.equal(joinTranscriptLines(null), "");
});

test("voice wav: 头部校验与时长估算", () => {
  const wav = makeWav(2);
  assert.equal(isWavBuffer(wav), true);
  assert.equal(isWavBuffer(Buffer.from("not a wav")), false);
  assert.equal(isWavBuffer(null), false);
  assert.equal(wavDurationSeconds(wav), 2);
  assert.equal(wavDurationSeconds(Buffer.alloc(10)), 0);
  assert.ok(VOICE_MAX_BYTES >= 16 * 1024 * 1024);
});

test("voice engine discovery: 显式路径、PATH 与模型优先级", () => {
  const files = new Set(["/custom/whisper-cli", "/opt/homebrew/bin/whisper-cli", "/models/ggml-small.bin"]);
  const exists = (p) => files.has(p);
  assert.equal(findWhisperCli({ env: { PIWEB_WHISPER_CLI: "/custom/whisper-cli" }, exists }), "/custom/whisper-cli");
  assert.equal(findWhisperCli({ env: { PATH: "/bin" }, exists }), "/opt/homebrew/bin/whisper-cli");
  assert.equal(findWhisperCli({ env: { PATH: "/bin" }, exists: () => false }), null);

  const serverExists = (p) => p === "/custom/whisper-server";
  assert.equal(
    findWhisperServer({ env: { PIWEB_WHISPER_SERVER: "/custom/whisper-server" }, exists: serverExists }),
    "/custom/whisper-server",
  );
  // 显式指定但不存在时视为禁用，不回退到 PATH 搜索
  assert.equal(
    findWhisperServer({
      env: { PIWEB_WHISPER_SERVER: "/missing", PATH: "/opt/homebrew/bin" },
      exists: (p) => p === "/opt/homebrew/bin/whisper-server",
    }),
    null,
  );

  const model = findWhisperModel({
    env: { PIWEB_WHISPER_MODEL_DIR: "/models" },
    home: "/home/none",
    exists,
    readdir: () => [],
  });
  assert.deepEqual(model, { path: "/models/ggml-small.bin", name: "ggml-small.bin" });

  const fallback = findWhisperModel({
    env: { PIWEB_WHISPER_MODEL_DIR: "/models" },
    home: "/home/none",
    exists: () => false,
    readdir: () => ["ggml-custom.bin", "readme.txt"],
  });
  assert.deepEqual(fallback, { path: "/models/ggml-custom.bin", name: "ggml-custom.bin" });
  assert.equal(
    findWhisperModel({ env: {}, home: "/home/none", exists: () => false, readdir: () => [] }),
    null,
  );
});

test("voice service: 无引擎时返回不可用并拒绝转写", async () => {
  const svc = createVoiceService({
    env: { PATH: "/nonexistent", PIWEB_WHISPER_MODEL_DIR: "/nonexistent" },
    home: "/nonexistent-home",
    exists: () => false,
    readdir: () => [],
  });
  assert.deepEqual(svc.status(), { available: false, engine: null, model: null });
  await assert.rejects(
    () => svc.transcribe({ buffer: makeWav(1), lang: "zh" }),
    (err) => err instanceof VoiceError && err.code === "unavailable",
  );
});

test("voice service: 假 whisper-cli 端到端转写、校验与串行排队", async () => {
  const dir = await mkdtemp(join(tmpdir(), "piweb-voice-test-"));
  try {
    const logPath = join(dir, "run.log");
    const cli = join(dir, "fake-whisper-cli");
    await writeFile(
      cli,
      `#!/bin/sh\necho start >> "${logPath}"\nsleep 0.1\necho "你好，世界" >> "${logPath}"\necho "你好，世界"\n`,
    );
    await chmod(cli, 0o755);
    const model = join(dir, "ggml-small.bin");
    await writeFile(model, "model");
    const svc = createVoiceService({
      env: {
        PIWEB_WHISPER_CLI: cli,
        PIWEB_WHISPER_MODEL: model,
        PIWEB_WHISPER_SERVER: "/nonexistent/whisper-server",
        PATH: "/nonexistent",
      },
      home: dir,
      tempRoot: dir,
    });

    assert.deepEqual(svc.status(), { available: true, engine: "whisper-cli", model: "ggml-small.bin" });
    await assert.rejects(
      () => svc.transcribe({ buffer: Buffer.from("bad"), lang: "zh" }),
      (err) => err instanceof VoiceError && err.code === "bad-audio",
    );

    const [a, b] = await Promise.all([
      svc.transcribe({ buffer: makeWav(1), lang: "zh-CN" }),
      svc.transcribe({ buffer: makeWav(1), lang: "zh-CN" }),
    ]);
    assert.equal(a.text, "你好，世界");
    assert.equal(b.text, "你好，世界");
    assert.equal(a.engine, "whisper-cli");

    // 两次任务必须串行执行：日志应为 start / 结果 / start / 结果
    const lines = (await readFile(logPath, "utf8")).trim().split(/\r?\n/);
    assert.deepEqual(lines, ["start", "你好，世界", "start", "你好，世界"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("voice service: 中文请求带简体提示参数，英文不加", async () => {
  const dir = await mkdtemp(join(tmpdir(), "piweb-voice-args-"));
  try {
    const cli = join(dir, "args-whisper-cli");
    await writeFile(cli, "#!/bin/sh\necho \"$@\"\n");
    await chmod(cli, 0o755);
    const model = join(dir, "ggml-small.bin");
    await writeFile(model, "model");
    const svc = createVoiceService({
      env: {
        PIWEB_WHISPER_CLI: cli,
        PIWEB_WHISPER_MODEL: model,
        PIWEB_WHISPER_SERVER: "/nonexistent/whisper-server",
        PATH: "/nonexistent",
      },
      home: dir,
      tempRoot: dir,
    });
    const zh = await svc.transcribe({ buffer: makeWav(1), lang: "zh-CN" });
    assert.match(zh.text, /-l zh\b/);
    assert.match(zh.text, /--prompt 以下是普通话的句子，使用简体中文。/);
    const en = await svc.transcribe({ buffer: makeWav(1), lang: "en-US" });
    assert.match(en.text, /-l en\b/);
    assert.doesNotMatch(en.text, /--prompt/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("voice service: 常驻 whisper-server 复用进程，失败时回退 whisper-cli", async () => {
  const dir = await mkdtemp(join(tmpdir(), "piweb-voice-server-"));
  try {
    const countPath = join(dir, "starts.log");
    const server = join(dir, "fake-whisper-server");
    // 假 whisper-server：解析 --port，/inference 返回 JSON，并记录启动次数
    await writeFile(
      server,
      `#!${process.execPath}\nimport { appendFileSync, writeFileSync } from "node:fs";\nimport { createServer } from "node:http";\nconst args = process.argv.slice(2);\nconst port = Number(args[args.indexOf("--port") + 1]);\nappendFileSync(${JSON.stringify(countPath)}, "start\\n");\ncreateServer((req, res) => {\n  if (req.method === "POST" && req.url === "/inference") {\n    req.resume();\n    req.on("end", () => {\n      res.writeHead(200, { "content-type": "application/json" });\n      res.end(JSON.stringify({ text: "流式 结果\\n" }));\n    });\n    return;\n  }\n  res.writeHead(200, { "content-type": "text/plain" });\n  res.end("ok");\n}).listen(port, "127.0.0.1");\n`,
    );
    await chmod(server, 0o755);
    const cli = join(dir, "fake-whisper-cli");
    await writeFile(cli, "#!/bin/sh\necho \"cli-fallback\"\n");
    await chmod(cli, 0o755);
    const model = join(dir, "ggml-small.bin");
    await writeFile(model, "model");
    const svc = createVoiceService({
      env: {
        PIWEB_WHISPER_CLI: cli,
        PIWEB_WHISPER_MODEL: model,
        PIWEB_WHISPER_SERVER: server,
        PATH: "/nonexistent",
      },
      home: dir,
      tempRoot: dir,
      serverIdleMs: 5000,
    });
    try {
      const a = await svc.transcribe({ buffer: makeWav(1), lang: "zh" });
      const b = await svc.transcribe({ buffer: makeWav(1), lang: "zh" });
      assert.equal(a.text, "流式 结果");
      assert.equal(b.text, "流式 结果");
      // 两次请求复用同一个常驻进程
      const starts = (await readFile(countPath, "utf8")).trim().split(/\r?\n/);
      assert.equal(starts.length, 1);
    } finally {
      svc.dispose();
    }

    // 常驻服务启动失败（脚本立即退出）时回退 whisper-cli
    const broken = join(dir, "broken-whisper-server");
    await writeFile(broken, "#!/bin/sh\nexit 1\n");
    await chmod(broken, 0o755);
    const svc2 = createVoiceService({
      env: {
        PIWEB_WHISPER_CLI: cli,
        PIWEB_WHISPER_MODEL: model,
        PIWEB_WHISPER_SERVER: broken,
        PATH: "/nonexistent",
      },
      home: dir,
      tempRoot: dir,
    });
    try {
      const c = await svc2.transcribe({ buffer: makeWav(1), lang: "zh" });
      assert.equal(c.text, "cli-fallback");
    } finally {
      svc2.dispose();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("voice service: 转写超时会终止子进程并报 timeout", async () => {
  const dir = await mkdtemp(join(tmpdir(), "piweb-voice-timeout-"));
  try {
    const cli = join(dir, "slow-whisper-cli");
    await writeFile(cli, "#!/bin/sh\nsleep 5\necho late\n");
    await chmod(cli, 0o755);
    const model = join(dir, "ggml-small.bin");
    await writeFile(model, "model");
    const svc = createVoiceService({
      env: {
        PIWEB_WHISPER_CLI: cli,
        PIWEB_WHISPER_MODEL: model,
        PIWEB_WHISPER_SERVER: "/nonexistent/whisper-server",
        PATH: "/nonexistent",
      },
      home: dir,
      tempRoot: dir,
    });
    await assert.rejects(
      () => svc.transcribe({ buffer: makeWav(1), lang: "zh", timeoutMs: 150 }),
      (err) => err instanceof VoiceError && err.code === "timeout",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
