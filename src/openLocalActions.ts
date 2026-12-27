/** 「在主机浏览器打开链接」的 toast 提示与在当前设备打开兜底逻辑 */
import { t } from "./i18n";
import {
  LocalOpenError,
  isAllowedLocalOpenUrl,
  openLocalBrowserRequest,
} from "./openLocalBrowser";
import { shortenOpenUrl } from "./openUrlPrompt";

export interface HostNotifyAction {
  label: string;
  onClick: () => void;
}

export type HostNotifyFn = (
  text: string,
  type?: "info" | "warning" | "error",
  action?: HostNotifyAction,
  durationMs?: number,
) => void;

/** 把服务端错误码映射为当前语言下的友好提示 */
export function describeLocalOpenError(err: unknown): string {
  const code = err instanceof LocalOpenError ? err.code : undefined;
  if (code === "LOCAL_OPEN_RATE_LIMITED") return t("打开请求太频繁，请稍后再试");
  if (code === "LOCAL_BROWSER_NO_DISPLAY") return t("主机没有可用的图形桌面环境");
  if (code === "LOCAL_BROWSER_UNAVAILABLE") {
    const detail = err instanceof Error ? err.message : "";
    return detail ? t("本机浏览器打开失败：{reason}", { reason: detail }) : t("本机浏览器打开失败");
  }
  if (code === "WATCH_ONLY") return t("只读围观身份无权打开本机浏览器");
  return err instanceof Error ? err.message : String(err);
}

/** 在当前（远程）设备新标签页打开链接 */
export function openInCurrentDevice(url: string): void {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
    // pi-lens-ignore: no-open-redirect — 用户主动点击在当前设备打开链接，URL 已校验为 http(s) 协议
    window.open(parsed.href, "_blank", "noopener,noreferrer");
  } catch {
    // 非法 URL 直接忽略
  }
}

/** 直接请求在主机打开并弹结果 toast（用于 Option/Alt+点击链接），失败时提供在当前设备打开的兜底按钮 */
export async function triggerOpenOnHost(url: string, notify: HostNotifyFn): Promise<boolean> {
  if (!isAllowedLocalOpenUrl(url)) {
    notify(t("只支持打开 http:// 或 https:// 链接"), "warning");
    return false;
  }
  try {
    await openLocalBrowserRequest(url);
    notify(t("已在主机浏览器打开：{url}", { url: shortenOpenUrl(url, 72) }), "info");
    return true;
  } catch (err) {
    notify(
      t("在主机打开失败：{reason}", { reason: describeLocalOpenError(err) }),
      "warning",
      {
        label: t("在当前设备打开"),
        onClick: () => openInCurrentDevice(url),
      },
      12_000,
    );
    return false;
  }
}
