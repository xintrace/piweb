import type { Message } from "./types";

/**
 * 计算「加载更早消息」后的新窗口起点。
 * 优先回退到上一个用户消息（一轮提问的起点），这样一次点击就能看到上一轮消息，
 * 而不是被中间大量的思考/工具条目耗尽固定窗口；前面没有用户消息时再按固定条数回退。
 */
export function earlierWindowStart(messages: Message[], windowStart: number, chunk: number): number {
  const start = Math.max(0, Math.min(windowStart, messages.length));
  if (start === 0) return 0;
  for (let i = start - 1; i >= 0; i -= 1) {
    if (messages[i]?.kind === "user") return i;
  }
  return Math.max(0, start - Math.max(1, chunk));
}
