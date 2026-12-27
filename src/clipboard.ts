/** 同步回退方案：textarea + execCommand（必须在用户手势内调用，否则会失败） */
function legacyCopy(text: string): boolean {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "-9999px";
    ta.style.opacity = "0";
    ta.style.pointerEvents = "none";
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch (e) {
    void e;
    return false;
  }
}

/** 复制文本到剪贴板：优先 Clipboard API，失败回退到 textarea + execCommand */
export async function copyToClipboard(text: string): Promise<boolean> {
  // iframe（如 Radius shell）可能被 Permissions Policy 禁止 Clipboard API；
  // 先同步尝试 execCommand，避免 await 之后用户手势失效导致回退也失败
  if (typeof window !== "undefined" && window.parent !== window && legacyCopy(text)) return true;
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {
    void e;
  }
  return legacyCopy(text);
}

/**
 * 等待异步文本（例如先请求服务端轮换分享 token）再写入剪贴板。
 * 必须在用户点击手势内同步调用：Chromium/Safari 支持给 ClipboardItem 传入 Promise<Blob>，
 * 可在 await 网络请求后仍完成写入；不支持时退化为文本就绪后再调用 copyToClipboard。
 */
export function copyDeferredToClipboard(textPromise: Promise<string>): Promise<boolean> {
  const canDefer =
    typeof ClipboardItem !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.clipboard?.write) &&
    typeof window !== "undefined" &&
    window.isSecureContext;
  if (canDefer) {
    try {
      const item = new ClipboardItem({
        "text/plain": textPromise.then((text) => new Blob([text], { type: "text/plain" })),
      });
      return navigator.clipboard.write([item]).then(
        () => true,
        () => textPromise.then((text) => copyToClipboard(text), () => false),
      );
    } catch {
      // ClipboardItem 构造失败时走下方回退
    }
  }
  return textPromise.then((text) => copyToClipboard(text), () => false);
}
