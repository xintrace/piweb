import { useCallback, useEffect, useRef, useState } from "react";
import { getLang, localeTag } from "../i18n";
import {
  buildDictationText,
  collectSpeechTranscript,
  encodeWav,
  getSpeechRecognitionCtor,
  getVoiceAvailability,
  joinSpeechParts,
  pcmPeak,
  recordingErrorMessageKey,
  resamplePcm,
  voiceAvailabilityMessageKey,
  voiceErrorMessageKey,
  type SpeechRecognitionLike,
} from "../voiceInput";
import { canRecordAudio, startPcmRecorder, type PcmRecorderHandle } from "../voiceRecorder";

/** 静音超时等导致的意外结束，最多连续自动重启几次（期间没有任何识别结果时计数） */
const MAX_AUTO_RESTARTS = 2;
/** 录音过短或几乎无声时不上传识别 */
const MIN_RECORD_SECONDS = 0.25;
const SILENCE_PEAK = 0.008;
/** 边说边转写的刷新间隔（毫秒） */
const LIVE_INTERVAL_MS = 1000;
/** 单次转写窗口上限（秒）：超过后把当前文本固化为前文，窗口重新开始，避免识别越来越慢 */
const MAX_WINDOW_SECONDS = 18;

export interface VoiceNotice {
  /** 中文提示 key，由组件通过 tr() 翻译 */
  key: string;
  kind: "error" | "info";
}

export interface VoiceInsertion {
  before: string;
  after: string;
}

export interface UseVoiceInputOptions {
  /** 开始录音时获取输入框的前后文本（识别结果插入两者之间） */
  getInsertion: () => VoiceInsertion;
  /** 把识别出的完整文本写回输入框 */
  onText: (text: string) => void;
  /** 只读/历史分支等禁用状态：变为禁用时停止录音 */
  disabled?: boolean;
}

export interface VoiceInputController {
  listening: boolean;
  /** 录音已停止、正在等待服务端最终转写结果 */
  transcribing: boolean;
  notice: VoiceNotice | null;
  /** 点击麦克风：未录音时开始，录音中停止 */
  toggle: () => void;
  /** 停止录音；ignoreResults=true 时丢弃后续迟到的识别结果（如已发送清空输入框） */
  stop: (options?: { ignoreResults?: boolean }) => void;
}

/**
 * 封装语音输入：
 * - 优先使用本机服务端转写：录音期间每秒把当前音频上传识别，边说边显示文字；
 *   停止后再做一次最终转写确认。不依赖外网；
 * - 服务端不可用时回退浏览器 Web Speech API（连续识别、临时结果实时写入、静音自动重启）。
 * 仅读写 refs 的事件处理不依赖 render 闭包，避免识别回调拿到过期状态。
 */
export function useVoiceInput({ getInsertion, onText, disabled = false }: UseVoiceInputOptions): VoiceInputController {
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [notice, setNotice] = useState<VoiceNotice | null>(null);

  const listeningRef = useRef(false);
  const transcribingRef = useRef(false);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const getInsertionRef = useRef(getInsertion);
  getInsertionRef.current = getInsertion;
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  /** 服务端转写是否可用：null = 尚未探测（先按可用尝试） */
  const serverVoiceRef = useRef<boolean | null>(null);
  /** 当前录音模式 */
  const modeRef = useRef<"server" | "speech" | null>(null);
  const recorderRef = useRef<PcmRecorderHandle | null>(null);
  /** 每次录音/取消自增，用于丢弃过期的异步结果 */
  const sessionRef = useRef(0);

  // 流式（边说边转写）状态
  const liveTimerRef = useRef<number | null>(null);
  const liveInflightRef = useRef(false);
  const liveAbortRef = useRef<AbortController | null>(null);
  /** 当前转写窗口起始样本索引 */
  const windowStartRef = useRef(0);
  /** 窗口切换时固化的前文文本 */
  const committedTextRef = useRef("");
  /** 当前窗口最近一次识别文本 */
  const liveTextRef = useRef("");
  const langRef = useRef("zh");

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const wantListeningRef = useRef(false);
  const ignoreResultsRef = useRef(false);
  const beforeRef = useRef("");
  const afterRef = useRef("");
  const committedRef = useRef("");
  const finalRef = useRef("");
  const interimRef = useRef("");
  const restartsRef = useRef(0);
  const noticeTimerRef = useRef<number | null>(null);

  const clearNoticeTimer = useCallback(() => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
  }, []);

  const showNotice = useCallback(
    (key: string, kind: VoiceNotice["kind"]) => {
      setNotice({ key, kind });
      clearNoticeTimer();
      noticeTimerRef.current = window.setTimeout(
        () => {
          noticeTimerRef.current = null;
          setNotice(null);
        },
        kind === "error" ? 7000 : 3500,
      );
    },
    [clearNoticeTimer],
  );

  const clearLiveTimer = useCallback(() => {
    if (liveTimerRef.current !== null) {
      window.clearInterval(liveTimerRef.current);
      liveTimerRef.current = null;
    }
  }, []);

  const abortLiveRequest = useCallback(() => {
    const controller = liveAbortRef.current;
    liveAbortRef.current = null;
    liveInflightRef.current = false;
    if (controller) controller.abort();
  }, []);

  // 探测本机服务端转写是否可用（不可用时回退 Web Speech API）
  useEffect(() => {
    let cancelled = false;
    fetch("/api/voice/status", { headers: { accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        serverVoiceRef.current = Boolean(data && data.ok !== false && data.available === true);
      })
      .catch(() => {
        if (!cancelled) serverVoiceRef.current = false;
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const writeText = useCallback(() => {
    const text = buildDictationText(
      beforeRef.current,
      committedRef.current,
      finalRef.current,
      interimRef.current,
      afterRef.current,
    );
    onTextRef.current(text);
  }, []);

  const finish = useCallback(() => {
    wantListeningRef.current = false;
    ignoreResultsRef.current = false;
    listeningRef.current = false;
    recognitionRef.current = null;
    clearLiveTimer();
    abortLiveRequest();
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder) recorder.cancel();
    modeRef.current = null;
    committedRef.current = "";
    finalRef.current = "";
    interimRef.current = "";
    committedTextRef.current = "";
    liveTextRef.current = "";
    windowStartRef.current = 0;
    restartsRef.current = 0;
    setListening(false);
  }, [abortLiveRequest, clearLiveTimer]);

  const startRecognitionRef = useRef<() => void>(() => {});

  const startRecognition = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      finish();
      showNotice(voiceAvailabilityMessageKey("unsupported"), "error");
      return;
    }
    let rec: SpeechRecognitionLike;
    try {
      rec = new Ctor();
    } catch {
      finish();
      showNotice("语音识别启动失败，请重试", "error");
      return;
    }
    recognitionRef.current = rec;
    rec.lang = localeTag(getLang());
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      if (recognitionRef.current !== rec || ignoreResultsRef.current) return;
      const { finalText, interimText } = collectSpeechTranscript(event.results);
      finalRef.current = finalText;
      interimRef.current = interimText;
      writeText();
    };

    rec.onerror = (event) => {
      if (recognitionRef.current !== rec) return;
      const code = event.error ?? "";
      if (code === "aborted") return;
      // 识别出错后立即结束录音状态（不依赖随后可能延迟的 onend），输入框里已识别出的文本保留
      showNotice(voiceErrorMessageKey(code), code === "no-speech" ? "info" : "error");
      finish();
    };

    rec.onend = () => {
      if (recognitionRef.current !== rec) return;
      recognitionRef.current = null;
      // 把本会话的文本并入已提交部分，自动重启后的新结果继续追加在后面
      const sessionText = joinSpeechParts([finalRef.current, interimRef.current]);
      committedRef.current = joinSpeechParts([committedRef.current, finalRef.current, interimRef.current]);
      finalRef.current = "";
      interimRef.current = "";
      if (wantListeningRef.current && !ignoreResultsRef.current) {
        restartsRef.current = sessionText ? 0 : restartsRef.current + 1;
        if (restartsRef.current <= MAX_AUTO_RESTARTS) {
          // 移动端 Chrome 静音后会自动结束会话；用户未点停止时无缝重启继续聆听
          startRecognitionRef.current();
          return;
        }
      }
      finish();
    };

    try {
      rec.start();
    } catch {
      if (recognitionRef.current === rec) recognitionRef.current = null;
      finish();
      showNotice("语音识别启动失败，请重试", "error");
    }
  }, [finish, showNotice, writeText]);
  startRecognitionRef.current = startRecognition;

  const startWebSpeech = useCallback(() => {
    if (disabledRef.current) return;
    const availability = getVoiceAvailability();
    if (availability !== "ok") {
      showNotice(voiceAvailabilityMessageKey(availability), "error");
      return;
    }
    const { before, after } = getInsertionRef.current();
    beforeRef.current = before;
    afterRef.current = after;
    committedRef.current = "";
    finalRef.current = "";
    interimRef.current = "";
    restartsRef.current = 0;
    ignoreResultsRef.current = false;
    wantListeningRef.current = true;
    listeningRef.current = true;
    modeRef.current = "speech";
    setListening(true);
    clearNoticeTimer();
    setNotice(null);
    startRecognition();
  }, [clearNoticeTimer, showNotice, startRecognition]);

  /** 把当前转写窗口的音频上传识别，并把结果实时写入输入框 */
  const transcribeLive = useCallback(async (session: number) => {
    const recorder = recorderRef.current;
    if (!recorder || session !== sessionRef.current || modeRef.current !== "server") return;
    if (liveInflightRef.current) return;
    const all = recorder.snapshot();
    const start = Math.min(windowStartRef.current, all.length);
    const windowSamples = all.subarray(start);
    const sampleRate = recorder.sampleRate || 16000;
    const seconds = windowSamples.length / sampleRate;
    if (seconds < MIN_RECORD_SECONDS) return;
    if (pcmPeak(windowSamples) < SILENCE_PEAK) return;
    if (seconds > MAX_WINDOW_SECONDS) {
      // 窗口太长：把当前文本固化，丢弃旧音频，避免每次重识别整段录音越来越慢
      const text = liveTextRef.current.trim();
      if (text) committedTextRef.current = joinSpeechParts([committedTextRef.current, text]);
      liveTextRef.current = "";
      windowStartRef.current = all.length;
      return;
    }
    const payload = encodeWav(resamplePcm(windowSamples, sampleRate, 16000), 16000);
    const controller = new AbortController();
    liveAbortRef.current = controller;
    liveInflightRef.current = true;
    try {
      const res = await fetch(`/api/voice/transcribe?lang=${langRef.current}`, {
        method: "POST",
        headers: { "content-type": "audio/wav" },
        body: new Blob([payload], { type: "audio/wav" }),
        signal: controller.signal,
      });
      if (session !== sessionRef.current) return;
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (session !== sessionRef.current) return;
      const text = typeof data?.text === "string" ? data.text.trim() : "";
      if (!text) return;
      liveTextRef.current = text;
      const combined = joinSpeechParts([committedTextRef.current, text]);
      onTextRef.current(buildDictationText(beforeRef.current, "", combined, "", afterRef.current));
    } catch {
      // 取消或网络波动：保留已有文字，等待下一次刷新
    } finally {
      if (liveAbortRef.current === controller) {
        liveAbortRef.current = null;
        liveInflightRef.current = false;
      }
    }
  }, []);

  const startServerRecording = useCallback(() => {
    if (disabledRef.current) return;
    const win = typeof window !== "undefined" ? window : undefined;
    if (win && win.isSecureContext === false) {
      showNotice(voiceAvailabilityMessageKey("insecure"), "error");
      return;
    }
    if (!canRecordAudio()) {
      showNotice(voiceAvailabilityMessageKey("unsupported"), "error");
      return;
    }
    const { before, after } = getInsertionRef.current();
    beforeRef.current = before;
    afterRef.current = after;
    ignoreResultsRef.current = false;
    wantListeningRef.current = true;
    listeningRef.current = true;
    modeRef.current = "server";
    committedTextRef.current = "";
    liveTextRef.current = "";
    windowStartRef.current = 0;
    // whisper 的 -l 参数：中文（含繁体）统一传 zh，日文 ja，俄文 ru，英文 en
    const voiceLang = getLang();
    langRef.current = voiceLang === "zh-TW" ? "zh" : voiceLang;
    setListening(true);
    clearNoticeTimer();
    setNotice(null);
    const session = ++sessionRef.current;
    startPcmRecorder()
      .then((handle) => {
        if (session !== sessionRef.current || !wantListeningRef.current || modeRef.current !== "server") {
          handle.cancel();
          return;
        }
        recorderRef.current = handle;
        clearLiveTimer();
        liveTimerRef.current = window.setInterval(() => {
          void transcribeLive(session);
        }, LIVE_INTERVAL_MS);
      })
      .catch((err) => {
        if (session !== sessionRef.current) return;
        finish();
        showNotice(recordingErrorMessageKey(err), "error");
      });
  }, [clearLiveTimer, clearNoticeTimer, finish, showNotice, transcribeLive]);

  /** 停止服务端录音并做最终转写 */
  const stopAndTranscribeServer = useCallback(async () => {
    const handle = recorderRef.current;
    recorderRef.current = null;
    clearLiveTimer();
    abortLiveRequest();
    wantListeningRef.current = false;
    listeningRef.current = false;
    modeRef.current = null;
    setListening(false);
    // 使录音阶段的异步结果全部失效
    sessionRef.current += 1;
    const session = sessionRef.current;
    if (!handle) {
      finish();
      return;
    }
    const all = handle.stop();
    const sampleRate = handle.sampleRate || 16000;
    const start = Math.min(windowStartRef.current, all.length);
    const windowSamples = all.subarray(start);
    const seconds = windowSamples.length / sampleRate;
    const combinedLive = joinSpeechParts([committedTextRef.current, liveTextRef.current]);
    if (seconds < MIN_RECORD_SECONDS || pcmPeak(windowSamples) < SILENCE_PEAK) {
      if (combinedLive) {
        onTextRef.current(buildDictationText(beforeRef.current, "", combinedLive, "", afterRef.current));
      } else {
        showNotice(voiceErrorMessageKey("no-speech"), "info");
      }
      return;
    }
    transcribingRef.current = true;
    setTranscribing(true);
    try {
      const wav = encodeWav(resamplePcm(windowSamples, sampleRate, 16000), 16000);
      const res = await fetch(`/api/voice/transcribe?lang=${langRef.current}`, {
        method: "POST",
        headers: { "content-type": "audio/wav" },
        body: new Blob([wav], { type: "audio/wav" }),
      });
      if (session !== sessionRef.current) return;
      if (!res.ok) {
        if (combinedLive) {
          onTextRef.current(buildDictationText(beforeRef.current, "", combinedLive, "", afterRef.current));
        } else if (res.status === 503) {
          showNotice("语音转写服务不可用，请检查本机语音识别配置", "error");
        } else {
          showNotice("语音转写失败，请重试", "error");
        }
        return;
      }
      const data = await res.json().catch(() => null);
      if (session !== sessionRef.current) return;
      const text = typeof data?.text === "string" ? data.text.trim() : "";
      const finalText = joinSpeechParts([committedTextRef.current, text || liveTextRef.current]);
      if (!finalText) {
        showNotice(voiceErrorMessageKey("no-speech"), "info");
        return;
      }
      onTextRef.current(buildDictationText(beforeRef.current, "", finalText, "", afterRef.current));
    } catch {
      if (session !== sessionRef.current) return;
      if (combinedLive) {
        onTextRef.current(buildDictationText(beforeRef.current, "", combinedLive, "", afterRef.current));
      } else {
        showNotice("语音转写失败，请重试", "error");
      }
    } finally {
      if (session === sessionRef.current) {
        transcribingRef.current = false;
        setTranscribing(false);
      }
    }
  }, [abortLiveRequest, clearLiveTimer, finish, showNotice]);

  const stop = useCallback(
    (options?: { ignoreResults?: boolean }) => {
      if (options?.ignoreResults) {
        // 取消进行中的转写，丢弃迟到的识别结果
        sessionRef.current += 1;
        if (transcribingRef.current) {
          transcribingRef.current = false;
          setTranscribing(false);
        }
      }
      if (modeRef.current === "server") {
        wantListeningRef.current = false;
        listeningRef.current = false;
        modeRef.current = null;
        clearLiveTimer();
        abortLiveRequest();
        const recorder = recorderRef.current;
        recorderRef.current = null;
        if (recorder) recorder.cancel();
        setListening(false);
        return;
      }
      const rec = recognitionRef.current;
      if (!rec && !listeningRef.current) return;
      wantListeningRef.current = false;
      if (options?.ignoreResults) ignoreResultsRef.current = true;
      listeningRef.current = false;
      setListening(false);
      if (rec) {
        try {
          rec.stop();
        } catch {
          try {
            rec.abort();
          } catch {
            // 忽略停止失败
          }
        }
      } else {
        finish();
      }
    },
    [abortLiveRequest, clearLiveTimer, finish],
  );

  const toggle = useCallback(() => {
    if (listeningRef.current) {
      if (modeRef.current === "server") void stopAndTranscribeServer();
      else stop();
      return;
    }
    if (transcribingRef.current || disabledRef.current) return;
    if (serverVoiceRef.current === false) startWebSpeech();
    else startServerRecording();
  }, [startServerRecording, startWebSpeech, stop, stopAndTranscribeServer]);

  // 变为只读（历史分支）时停止录音
  useEffect(() => {
    if (disabled) stop({ ignoreResults: true });
  }, [disabled, stop]);

  // 卸载时停止录音并清理定时器
  useEffect(
    () => () => {
      sessionRef.current += 1;
      wantListeningRef.current = false;
      ignoreResultsRef.current = true;
      clearLiveTimer();
      abortLiveRequest();
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      if (rec) {
        try {
          rec.abort();
        } catch {
          // 卸载时中止失败无需处理
        }
      }
      const recorder = recorderRef.current;
      recorderRef.current = null;
      if (recorder) recorder.cancel();
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    },
    [abortLiveRequest, clearLiveTimer],
  );

  return { listening, transcribing, notice, toggle, stop };
}
