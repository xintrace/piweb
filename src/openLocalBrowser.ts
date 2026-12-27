/** 「在主机（本机）浏览器打开链接」纯函数与请求封装（零外部模块依赖，便于独立单测） */

export class LocalOpenError extends Error {
  code?: string;
  status?: number;

  constructor(message: string, options: { code?: string; status?: number } = {}) {
    super(message);
    this.name = "LocalOpenError";
    this.code = options.code;
    this.status = options.status;
  }
}

/** 客户端校验只允许 http/https 外部链接 */
export function isAllowedLocalOpenUrl(url: unknown): url is string {
  if (typeof url !== "string" || !url || url.length > 4096) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/** 从终端文本（可带 ANSI 转义）里提取最近出现的 http(s) 链接，供「在主机打开」预填 */
export function extractLastHttpUrl(input: string): string | null {
  const plain = String(input ?? "")
    // 常见 CSI / OSC 转义序列
    .replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g, "")
    .replace(/\r/g, "\n");
  const re = /https?:\/\/[^\s"'<>（）【】《》]+/gi;
  let match: RegExpExecArray | null;
  let last: string | null = null;
  while ((match = re.exec(plain)) !== null) {
    // 去掉 URL 末尾粘连的英文标点与右括号
    const cleaned = match[0].replace(/[.,;:!?)\]}，。；：！？]+$/g, "");
    if (isAllowedLocalOpenUrl(cleaned)) last = cleaned;
  }
  return last;
}

/** 请求在 piweb 服务器（主机）的桌面浏览器打开 URL；失败抛出带 code 的 LocalOpenError */
export async function openLocalBrowserRequest(url: string): Promise<void> {
  const res = await fetch("/api/open-local-browser", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-piweb-open-local": "1",
    },
    body: JSON.stringify({ url }),
  });
  let data: { error?: unknown; code?: unknown } = {};
  try {
    data = (await res.json()) as { error?: unknown; code?: unknown };
  } catch {
    // 非 JSON 响应时走状态码兜底
  }
  if (!res.ok) {
    throw new LocalOpenError(typeof data.error === "string" && data.error ? data.error : `HTTP ${res.status}`, {
      code: typeof data.code === "string" ? data.code : undefined,
      status: res.status,
    });
  }
}
