import type { AssistantMessage, Message } from "./types";

export interface RoundStats {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
  /** 本轮墙钟耗时（从用户消息到轮末，含工具执行） */
  durationSec: number | null;
  /** 有输出的模型请求耗时之和（含首 token 延迟）；任一次缺计时则为空 */
  requestSec: number | null;
  /** 首 token 到达后的解码耗时之和；用于与网关生成速度同口径展示 */
  decodeSec: number | null;
  /** 输出 tokens ÷ 模型请求耗时（含首 token 延迟，仅作 tooltip 参考） */
  avgTps: number | null;
  /** 各条可信请求的纯解码速度中位数（不含首 token 延迟与工具执行，与 magpie 同口径） */
  outputTps: number | null;
  model: string | null;
  toolCalls: number;
  toolErrors: number;
  stopReason: string | null;
  errorMessage: string | null;
  hasUsage: boolean;
}

function isNonnegativeMs(ms: number | undefined): ms is number {
  return typeof ms === "number" && Number.isFinite(ms) && ms >= 0;
}

function requestDurationMs(m: AssistantMessage): number | null {
  if (isNonnegativeMs(m.durationMs) && m.durationMs > 0) return m.durationMs;
  if (isNonnegativeMs(m.ttftMs) && isNonnegativeMs(m.decodeMs)) {
    const total = m.ttftMs + m.decodeMs;
    if (Number.isFinite(total) && total > 0) return total;
  }
  return null;
}

function decodeDurationMs(m: AssistantMessage): number | null {
  if (isNonnegativeMs(m.decodeMs) && m.decodeMs > 0) return m.decodeMs;
  if (isNonnegativeMs(m.ttftMs) && isNonnegativeMs(m.durationMs) && m.durationMs > m.ttftMs) {
    return m.durationMs - m.ttftMs;
  }
  return null;
}

// 解码窗口可信性阈值：对齐 magpie 的 DecodeWindow / held burst 规则（MinDecodeMs / MaxDecodeSpeed / HeldShare / HeldWindowMs）
const MIN_DECODE_MS = 100;
const MAX_DECODE_SPEED = 10_000;
const HELD_WINDOW_MS = 1_000;
const HELD_SHARE = 4;

/**
 * 一条模型请求的解码速度是否可信：
 * - 解码窗口至少 100ms，否则计时精度不足以得出速度；
 * - 速度不超过 10000 tokens/s，否则内容几乎一次性到达；
 * - 窗口不足 1s 时首个 token 的等待不能超过窗口 4 倍，否则是网关攒完一次性吐出（held burst）。
 */
function trustDecodeWindow(output: number, ttftMs: number | null, decodeMs: number): boolean {
  if (output <= 0 || decodeMs < MIN_DECODE_MS) return false;
  if (output * 1000 > MAX_DECODE_SPEED * decodeMs) return false;
  if (decodeMs < HELD_WINDOW_MS && ttftMs !== null && ttftMs > HELD_SHARE * decodeMs) return false;
  return true;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function collectRoundStats(round: readonly Message[]): RoundStats {
  const s: RoundStats = {
    input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0,
    durationSec: null, requestSec: null, decodeSec: null, avgTps: null, outputTps: null, model: null,
    toolCalls: 0, toolErrors: 0, stopReason: null, errorMessage: null, hasUsage: false,
  };
  let startTs: number | null = null;
  let endTs: number | null = null;
  let requestMs = 0;
  let decodeMs = 0;
  let requestTimingComplete = true;
  let decodeTimingComplete = true;
  const trustworthyTps: number[] = [];
  for (const m of round) {
    if (m.kind === "user" || m.kind === "assistant") {
      const ts = m.timestamp ? Date.parse(m.timestamp) : NaN;
      if (Number.isFinite(ts)) {
        if (startTs === null) startTs = ts;
        endTs = ts;
      }
    }
    if (m.kind !== "assistant") continue;
    if (m.usage) {
      s.hasUsage = true;
      s.input += m.usage.input ?? 0;
      s.output += m.usage.output ?? 0;
      s.cacheRead += m.usage.cacheRead ?? 0;
      s.cacheWrite += m.usage.cacheWrite ?? 0;
      s.cost += m.usage.cost?.total ?? 0;
      if (m.usage.output > 0) {
        const reqMs = requestDurationMs(m);
        if (reqMs === null) requestTimingComplete = false;
        else requestMs += reqMs;
        const decMs = decodeDurationMs(m);
        if (decMs === null) decodeTimingComplete = false;
        else {
          decodeMs += decMs;
          const ttftMs = isNonnegativeMs(m.ttftMs) ? m.ttftMs : null;
          if (trustDecodeWindow(m.usage.output, ttftMs, decMs)) {
            trustworthyTps.push(m.usage.output / (decMs / 1000));
          }
        }
      }
    }
    if (m.model) s.model = m.model.split("/").pop() ?? m.model;
    if (m.stopReason) s.stopReason = m.stopReason;
    if (m.errorMessage) s.errorMessage = m.errorMessage;
    for (const part of m.parts) {
      if (part.kind !== "tool") continue;
      s.toolCalls += 1;
      if (part.status === "err") s.toolErrors += 1;
    }
  }
  // 手动终止（aborted）不算模型出错：已显示「已中止」徽标，不再提示错误信息。
  if (s.stopReason === "aborted") s.errorMessage = null;
  if (startTs !== null && endTs !== null && endTs >= startTs) {
    s.durationSec = Math.round((endTs - startTs) / 100) / 10;
  }
  if (requestTimingComplete && requestMs > 0 && Number.isFinite(requestMs) && s.output > 0) {
    s.requestSec = requestMs / 1000;
    s.avgTps = s.output / s.requestSec;
  }
  // 不可信窗口（过短、过快或 held burst）不参与速度统计；聚合取中位数，避免个别异常请求拉偏整轮速度。
  if (decodeTimingComplete && decodeMs > 0 && Number.isFinite(decodeMs) && s.output > 0 && Number.isFinite(s.output)) {
    s.decodeSec = decodeMs / 1000;
  }
  if (trustworthyTps.length > 0) {
    s.outputTps = median(trustworthyTps);
  }
  return s;
}
