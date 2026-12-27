/** 远程「本机请求打开网页」提示的去重与展示辅助 */

export const OPEN_URL_TOAST_DURATION_MS = 30_000;

/** 按事件 id 去重，避免 SSE 重连补发同一条请求时重复弹窗 */
export function createOpenUrlDeduper({ ttlMs = 120_000, now = () => Date.now() } = {}) {
  const seenAt = new Map<string, number>();

  return {
    /** 首次见到返回 true，重复返回 false */
    seen(id: string): boolean {
      const t = now();
      for (const [key, at] of seenAt) {
        if (t - at > ttlMs) seenAt.delete(key);
      }
      if (seenAt.has(id)) return false;
      seenAt.set(id, t);
      return true;
    },
  };
}

/** 客户端再次校验只打开 http/https 外部链接 */
export function isAllowedOpenUrl(url: unknown): url is string {
  if (typeof url !== "string" || !url || url.length > 4096) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/** 过长 URL 中间省略，保留域名与开头，便于用户在提示条中辨认目标 */
export function shortenOpenUrl(url: string, maxLength = 64): string {
  if (url.length <= maxLength) return url;
  const head = Math.ceil((maxLength - 1) * 0.45);
  const tail = maxLength - 1 - head;
  return `${url.slice(0, head)}…${url.slice(url.length - tail)}`;
}
