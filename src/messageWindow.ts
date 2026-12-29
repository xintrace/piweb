import type { Message } from "./types";

/**
 * 计算「加载更早消息」后的新窗口起点。
 * 每次至少回退 chunk 条消息，避免在消息交替的会话里一次只多出一条；
 * 若回退区间内存在用户消息，则对齐到该区间内最早的用户消息（一轮提问的起点），
 * 让新展开的内容从完整轮次开始。
 */
export function earlierWindowStart(messages: Message[], windowStart: number, chunk: number): number {
  const start = Math.max(0, Math.min(windowStart, messages.length));
  if (start === 0) return 0;
  const base = Math.max(0, start - Math.max(1, chunk));
  for (let i = base; i < start; i += 1) {
    if (messages[i]?.kind === "user") return i;
  }
  return base;
}
