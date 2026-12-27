import type { DoneSoundMode } from "./stationPrefs";

/** 两次完成提示音的最小间隔，避免多个会话同时结束连响 */
export const DONE_SOUND_MIN_INTERVAL_MS = 1500;

/** 纯函数：根据偏好、页面是否在后台与节流时间判断本次是否应播放提示音 */
export function shouldPlayDoneSound(
  mode: DoneSoundMode,
  inBackground: boolean,
  now: number,
  lastPlayedAt: number,
): boolean {
  if (mode === "off") return false;
  if (mode === "background" && !inBackground) return false;
  if (lastPlayedAt > 0 && now - lastPlayedAt < DONE_SOUND_MIN_INTERVAL_MS) return false;
  return true;
}

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as Window & { webkitAudioContext?: AudioContextCtor };
  return window.AudioContext ?? w.webkitAudioContext ?? null;
}

let sharedCtx: AudioContext | null = null;
let lastPlayedAt = 0;

function getSharedAudioContext(): AudioContext | null {
  if (sharedCtx) return sharedCtx;
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  try {
    sharedCtx = new Ctor();
  } catch {
    sharedCtx = null;
  }
  return sharedCtx;
}

function scheduleTone(ctx: AudioContext, freq: number, startAt: number, duration: number, peak: number): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, startAt);
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(peak, startAt + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + duration + 0.03);
}

/**
 * 播放任务完成提示音（清脆的「叮-咚」双音，无需外部音频文件）。
 * @param force 为 true 时跳过节流（设置页「试听」使用）
 */
export function playDoneSound(force = false): void {
  const now = Date.now();
  if (!force && !shouldPlayDoneSound("always", false, now, lastPlayedAt)) return;
  const ctx = getSharedAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  const t0 = ctx.currentTime + 0.02;
  scheduleTone(ctx, 783.99, t0, 0.18, 0.14);
  scheduleTone(ctx, 1046.5, t0 + 0.11, 0.38, 0.16);
  lastPlayedAt = now;
}

/** 在用户手势（点击/按键）中预热并解锁 AudioContext，避免浏览器自动播放策略拦截提示音 */
export function primeDoneSound(): void {
  const ctx = getSharedAudioContext();
  if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
}
