/**
 * 浏览器端 PCM 录音器：用 Web Audio API 直接采集单声道 Float32 PCM，
 * 避免 MediaRecorder 的 webm/mp4 编码兼容问题，停止后可直接重采样编码成 WAV 上传。
 */

export interface PcmRecorderHandle {
  sampleRate: number;
  /** 当前已采集的全部 PCM 样本副本（用于边说边转写，不中断录音） */
  snapshot(): Float32Array;
  /** 停止录音并返回采集到的 PCM 样本 */
  stop(): Float32Array;
  /** 丢弃录音并释放麦克风 */
  cancel(): void;
}

type AudioContextCtor = new () => AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  // SAFETY: Safari 旧版只在 window.webkitAudioContext 暴露构造函数，DOM 类型里没有该字段
  const w = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** 当前环境是否具备录音能力（需要安全上下文与 getUserMedia） */
export function canRecordAudio(): boolean {
  if (typeof navigator === "undefined") return false;
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") return false;
  return getAudioContextCtor() !== null;
}

/**
 * 开始采集 PCM。需要在用户点击手势中同步调用：
 * 内部先同步创建 AudioContext（移动端 Safari 要求手势内创建/恢复），再异步申请麦克风。
 */
export async function startPcmRecorder(): Promise<PcmRecorderHandle> {
  const Ctor = getAudioContextCtor();
  if (!Ctor) throw new Error("audio-context-unsupported");
  const ctx = new Ctor();
  // 手势内先尝试恢复，避免 iOS 上 AudioContext 停在 suspended
  if (ctx.state === "suspended") void ctx.resume().catch(() => {});

  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    if (ctx.state === "suspended") await ctx.resume().catch(() => {});
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const chunks: Float32Array[] = [];
    processor.onaudioprocess = (event) => {
      chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
    };
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(processor);
    processor.connect(mute);
    mute.connect(ctx.destination);

    let finished = false;
    const cleanup = () => {
      processor.onaudioprocess = null;
      try {
        source.disconnect();
        processor.disconnect();
        mute.disconnect();
      } catch {
        // 忽略断开失败
      }
      for (const track of stream?.getTracks() ?? []) track.stop();
      void ctx.close().catch(() => {});
    };
    const merge = () => {
      let total = 0;
      for (const chunk of chunks) total += chunk.length;
      const merged = new Float32Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      return merged;
    };
    return {
      sampleRate: ctx.sampleRate,
      snapshot() {
        return merge();
      },
      stop() {
        if (finished) return merge();
        finished = true;
        cleanup();
        return merge();
      },
      cancel() {
        if (finished) return;
        finished = true;
        chunks.length = 0;
        cleanup();
      },
    };
  } catch (e) {
    for (const track of stream?.getTracks() ?? []) track.stop();
    void ctx.close().catch(() => {});
    throw e;
  }
}
