/**
 * 手机端语音输入（Web Speech API / SpeechRecognition）的纯逻辑工具。
 * 不依赖 React 与真实 DOM，便于在 Node 测试中直接验证文本拼接与错误映射。
 */

export interface SpeechAlternativeLike {
  transcript: string;
}

export interface SpeechResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly 0: SpeechAlternativeLike;
}

export interface SpeechResultListLike {
  readonly length: number;
  readonly [index: number]: SpeechResultLike;
}

export interface SpeechResultEventLike {
  readonly results: SpeechResultListLike;
  readonly resultIndex?: number;
}

export interface SpeechErrorEventLike {
  readonly error?: string;
  readonly message?: string;
}

/** SpeechRecognition 最小接口，兼容标准名与 webkit 前缀实现 */
export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives?: number;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onerror: ((event: SpeechErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface SpeechWindow {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
  isSecureContext?: boolean;
}

/** 读取当前环境可用的 SpeechRecognition 构造函数（Chrome 用 webkit 前缀，新版本为标准名） */
export function getSpeechRecognitionCtor(win: unknown = typeof window !== "undefined" ? window : undefined): SpeechRecognitionCtor | null {
  if (!win || typeof win !== "object") return null;
  const w = win as SpeechWindow;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * 语音输入可用性：
 * - ok：可启动识别
 * - insecure：非安全上下文（如局域网 HTTP），浏览器不提供语音识别
 * - unsupported：浏览器不支持 Web Speech API
 */
export type VoiceAvailability = "ok" | "insecure" | "unsupported";

export function getVoiceAvailability(win: unknown = typeof window !== "undefined" ? window : undefined): VoiceAvailability {
  if (!win || typeof win !== "object") return "unsupported";
  const w = win as SpeechWindow;
  // 非安全上下文下即使浏览器暴露了构造函数也无法使用；先提示需要 HTTPS，比“不支持”更有指导性
  if (w.isSecureContext === false) return "insecure";
  if (!getSpeechRecognitionCtor(w)) return "unsupported";
  return "ok";
}

/** 拼接相邻两段文本：两侧都是 ASCII 字母/数字时补一个空格（英文分词需要），中文直接相连 */
export function joinSpeechBoundary(left: string, right: string): string {
  if (!left) return right;
  if (!right) return left;
  const needsSpace = /[A-Za-z0-9]$/.test(left) && /^[A-Za-z0-9]/.test(right);
  return needsSpace ? `${left} ${right}` : `${left}${right}`;
}

/** 合并若干识别片段，逐段去掉首尾空白并处理英文词间空格 */
export function joinSpeechParts(parts: readonly string[]): string {
  let out = "";
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;
    out = joinSpeechBoundary(out, part);
  }
  return out;
}

/** 从 SpeechRecognitionEvent.results 汇总本次识别会话的 final 与 interim 文本 */
export function collectSpeechTranscript(
  results: ArrayLike<SpeechResultLike> | null | undefined,
): { finalText: string; interimText: string } {
  const finals: string[] = [];
  const interims: string[] = [];
  if (!results) return { finalText: "", interimText: "" };
  for (let i = 0; i < results.length; i += 1) {
    const result = results[i];
    const transcript = result?.[0]?.transcript;
    if (typeof transcript !== "string" || !transcript.trim()) continue;
    if (result.isFinal) finals.push(transcript);
    else interims.push(transcript);
  }
  return { finalText: joinSpeechParts(finals), interimText: joinSpeechParts(interims) };
}

/**
 * 生成写回输入框的完整文本：
 * before + [已提交的识别文本 + 本次 final + 本次 interim] + after。
 * 实时结果与最终结果都走同一函数，避免 interim 文本重复叠加。
 */
export function buildDictationText(
  before: string,
  committed: string,
  finalText: string,
  interimText: string,
  after: string,
): string {
  const spoken = joinSpeechParts([committed, finalText, interimText]);
  return joinSpeechBoundary(joinSpeechBoundary(before, spoken), after);
}

/** 线性插值重采样（语音识别只需要 16kHz 单声道） */
export function resamplePcm(samples: Float32Array, fromRate: number, toRate = 16000): Float32Array {
  if (samples.length === 0 || !(fromRate > 0) || !(toRate > 0) || fromRate === toRate) return samples;
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, samples.length - 1);
    const frac = pos - i0;
    out[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
  }
  return out;
}

/** 峰值音量（0~1），用于判断是否静音 */
export function pcmPeak(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = Math.abs(samples[i]);
    if (v > peak) peak = v;
  }
  return peak;
}

/** 把 Float32 PCM 编码为 16-bit 单声道 WAV（44 字节 RIFF 头） */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array<ArrayBuffer> {
  const dataBytes = samples.length * 2;
  const out = new Uint8Array(44 + dataBytes);
  const view = new DataView(out.buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
  }
  return out;
}

/** 浏览器录音（getUserMedia）失败时的提示 key */
export function recordingErrorMessageKey(error: unknown): string {
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String((error as { name?: unknown }).name ?? "")
      : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "麦克风权限被拒绝，请在浏览器设置中允许使用麦克风";
    case "NotFoundError":
    case "OverconstrainedError":
      return "未检测到可用的麦克风";
    case "NotReadableError":
      return "麦克风被其他应用占用，请关闭后重试";
    default:
      return "语音识别启动失败，请重试";
  }
}

/** 把识别错误码映射到中文提示 key（由组件经 tr() 翻译） */
export function voiceErrorMessageKey(code: string | undefined): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "麦克风权限被拒绝，请在浏览器设置中允许使用麦克风";
    case "audio-capture":
      return "未检测到可用的麦克风";
    case "network":
      return "语音识别需要网络连接，请检查网络后重试";
    case "language-not-supported":
      return "当前语言不支持语音识别";
    case "no-speech":
      return "没有听到说话内容，请再试一次";
    default:
      return "语音识别出错，请重试";
  }
}

/** 可用性不是 ok 时的提示 key */
export function voiceAvailabilityMessageKey(availability: Exclude<VoiceAvailability, "ok">): string {
  return availability === "insecure"
    ? "语音输入需要 HTTPS 连接，请通过公网或本机 localhost 访问"
    : "当前浏览器不支持语音输入，请使用输入法自带的语音输入";
}
