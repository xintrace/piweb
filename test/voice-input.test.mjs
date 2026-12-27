import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDictationText,
  collectSpeechTranscript,
  encodeWav,
  getSpeechRecognitionCtor,
  getVoiceAvailability,
  joinSpeechBoundary,
  joinSpeechParts,
  pcmPeak,
  recordingErrorMessageKey,
  resamplePcm,
  voiceAvailabilityMessageKey,
  voiceErrorMessageKey,
} from "../src/voiceInput.ts";

function makeResults(items) {
  return items.map(([transcript, isFinal]) => ({ isFinal, length: 1, 0: { transcript } }));
}

test("voice availability: 安全上下文、非安全上下文与不支持的环境", () => {
  class FakeRecognition {}
  assert.equal(getSpeechRecognitionCtor(null), null);
  assert.equal(getSpeechRecognitionCtor({}), null);
  assert.equal(getSpeechRecognitionCtor({ SpeechRecognition: FakeRecognition }), FakeRecognition);
  assert.equal(getSpeechRecognitionCtor({ webkitSpeechRecognition: FakeRecognition }), FakeRecognition);
  // 标准名优先于 webkit 前缀
  assert.equal(
    getSpeechRecognitionCtor({ SpeechRecognition: FakeRecognition, webkitSpeechRecognition: class {} }),
    FakeRecognition,
  );

  assert.equal(getVoiceAvailability({ isSecureContext: true, webkitSpeechRecognition: FakeRecognition }), "ok");
  assert.equal(getVoiceAvailability({ isSecureContext: true }), "unsupported");
  assert.equal(getVoiceAvailability({ isSecureContext: false }), "insecure");
  assert.equal(getVoiceAvailability({ isSecureContext: false, webkitSpeechRecognition: FakeRecognition }), "insecure");
  assert.equal(getVoiceAvailability(undefined), "unsupported");
});

test("speech text join: 中文直接相连，英文词间补空格，保留已有标点与换行", () => {
  assert.equal(joinSpeechBoundary("你好", "世界"), "你好世界");
  assert.equal(joinSpeechBoundary("hello", "world"), "hello world");
  assert.equal(joinSpeechBoundary("hello ", "world"), "hello world");
  assert.equal(joinSpeechBoundary("你好", "hello"), "你好hello");
  assert.equal(joinSpeechBoundary("hello", "你好"), "hello你好");
  assert.equal(joinSpeechBoundary("", "abc"), "abc");
  assert.equal(joinSpeechParts(["  你好 ", " ", "世界"]), "你好世界");
  assert.equal(joinSpeechParts(["hello", "world", "again"]), "hello world again");
  assert.equal(joinSpeechParts([]), "");
});

test("collectSpeechTranscript: 汇总 final 与 interim，忽略空结果", () => {
  const results = makeResults([
    ["你好", true],
    ["世界", false],
    ["   ", false],
  ]);
  assert.deepEqual(collectSpeechTranscript(results), { finalText: "你好", interimText: "世界" });
  assert.deepEqual(collectSpeechTranscript(makeResults([["one", true], ["two", true], ["three", false]])), {
    finalText: "one two",
    interimText: "three",
  });
  assert.deepEqual(collectSpeechTranscript(null), { finalText: "", interimText: "" });
  assert.deepEqual(collectSpeechTranscript([]), { finalText: "", interimText: "" });
  // 缺少 alternatives 的异常结果被忽略
  assert.deepEqual(collectSpeechTranscript([{ isFinal: true, length: 0 }]), { finalText: "", interimText: "" });
});

test("buildDictationText: 光标插入、临时结果替换不叠加、自动重启后继续追加", () => {
  // 空输入框：interim 实时显示
  assert.equal(buildDictationText("", "", "", "你好", ""), "你好");
  // interim 变为 final（同一句不会重复）
  assert.equal(buildDictationText("", "", "你好世界", "", ""), "你好世界");
  // 光标在中间：识别结果插入光标处，保留前后文本（英文边界补空格）
  assert.equal(buildDictationText("say ", "", "hello", "world", " now"), "say hello world now");
  assert.equal(buildDictationText("前文：", "", "你好", "", "。后文"), "前文：你好。后文");
  // 自动重启：committed 保留旧会话文本，再追加新会话 final/interim
  assert.equal(buildDictationText("", "第一句。", "第二句", "第三", ""), "第一句。第二句第三");
  // 英文自动重启：committed 与 final 之间补空格
  assert.equal(buildDictationText("", "hello", "world", "again", ""), "hello world again");
});

test("voice recording helpers: 重采样、峰值与 WAV 编码", () => {
  // 48kHz → 16kHz：长度缩为 1/3，单频正弦波仍保持幅度
  const src = new Float32Array(480).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / 48000));
  const down = resamplePcm(src, 48000, 16000);
  assert.equal(down.length, 160);
  assert.ok(pcmPeak(down) > 0.9);
  // 同采样率直接返回原数组；空数组安全
  assert.equal(resamplePcm(src, 16000, 16000), src);
  assert.equal(resamplePcm(new Float32Array(0), 48000, 16000).length, 0);
  assert.equal(pcmPeak(new Float32Array([0, -0.5, 0.25])), 0.5);

  const wav = encodeWav(new Float32Array([0, 0.5, -0.5, 1]), 16000);
  const view = new DataView(wav.buffer);
  assert.equal(wav.length, 44 + 4 * 2);
  assert.equal(Buffer.from(wav.buffer, 0, 4).toString("ascii"), "RIFF");
  assert.equal(Buffer.from(wav.buffer, 8, 4).toString("ascii"), "WAVE");
  assert.equal(view.getUint32(4, true), 36 + 8);
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 1); // 单声道
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint32(28, true), 32000);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 8);
  assert.equal(view.getInt16(44, true), 0);
  assert.equal(view.getInt16(46, true), Math.round(0.5 * 0x7fff));
  assert.equal(view.getInt16(48, true), Math.round(-0.5 * 0x8000));
  assert.equal(view.getInt16(50, true), 0x7fff);
});

test("recording error messages: getUserMedia 错误名映射", () => {
  assert.equal(recordingErrorMessageKey({ name: "NotAllowedError" }), "麦克风权限被拒绝，请在浏览器设置中允许使用麦克风");
  assert.equal(recordingErrorMessageKey({ name: "SecurityError" }), "麦克风权限被拒绝，请在浏览器设置中允许使用麦克风");
  assert.equal(recordingErrorMessageKey({ name: "NotFoundError" }), "未检测到可用的麦克风");
  assert.equal(recordingErrorMessageKey({ name: "NotReadableError" }), "麦克风被其他应用占用，请关闭后重试");
  assert.equal(recordingErrorMessageKey(new Error("boom")), "语音识别启动失败，请重试");
  assert.equal(recordingErrorMessageKey(null), "语音识别启动失败，请重试");
});

test("voice error messages: 错误码映射到对应提示", () => {
  assert.equal(voiceErrorMessageKey("not-allowed"), "麦克风权限被拒绝，请在浏览器设置中允许使用麦克风");
  assert.equal(voiceErrorMessageKey("service-not-allowed"), "麦克风权限被拒绝，请在浏览器设置中允许使用麦克风");
  assert.equal(voiceErrorMessageKey("audio-capture"), "未检测到可用的麦克风");
  assert.equal(voiceErrorMessageKey("network"), "语音识别需要网络连接，请检查网络后重试");
  assert.equal(voiceErrorMessageKey("language-not-supported"), "当前语言不支持语音识别");
  assert.equal(voiceErrorMessageKey("no-speech"), "没有听到说话内容，请再试一次");
  assert.equal(voiceErrorMessageKey("something-else"), "语音识别出错，请重试");
  assert.equal(voiceErrorMessageKey(undefined), "语音识别出错，请重试");

  assert.equal(voiceAvailabilityMessageKey("insecure"), "语音输入需要 HTTPS 连接，请通过公网或本机 localhost 访问");
  assert.equal(
    voiceAvailabilityMessageKey("unsupported"),
    "当前浏览器不支持语音输入，请使用输入法自带的语音输入",
  );
});
