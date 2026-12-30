/**
 * macOS 桌面壳（隐藏系统标题栏）下补回窗口拖拽能力。
 *
 * 原生壳在 documentStart 给 <html> 加上 `piweb-macos-shell`，
 * 并注册 message handler `piwebWindowDrag` 调用 NSWindow.performDrag(with:)。
 * 只有在标题栏/侧栏顶部的空白区域按下时才触发拖拽，避免影响标签、按钮等交互。
 */

type WindowDragBridge = {
  postMessage: (message: unknown) => void;
};

const INTERACTIVE_SELECTOR = [
  "button",
  "a",
  "input",
  "textarea",
  "select",
  "label",
  "[role='tab']",
  "[contenteditable='true']",
  ".main-tab",
  ".session",
  ".window-actions",
  ".sb-top-row",
].join(",");

/** 顶部空白区域的高度（与 CSS 中侧栏顶部给交通灯预留的 38px 对齐） */
const DRAG_BAND_HEIGHT = 36;

type ShellLangWindow = Window & {
  webkit?: { messageHandlers?: { piwebLang?: { postMessage: (message: unknown) => void } } };
  chrome?: { webview?: { postMessage?: (message: unknown) => void } };
};

/** 把界面语言同步给桌面壳（macOS 原生菜单 / Windows 菜单栏与对话框），无桌面壳时静默忽略 */
export function notifyShellLang(lang: string): void {
  if (typeof window === "undefined") return;
  const w = window as ShellLangWindow;
  try {
    const wk = w.webkit?.messageHandlers?.piwebLang;
    if (wk) {
      wk.postMessage({ lang });
      return;
    }
    w.chrome?.webview?.postMessage?.({ type: "lang", lang });
  } catch {
    // 原生桥异常时忽略，不影响页面语言
  }
}

export function installMacShellWindowDrag(): void {
  if (!document.documentElement.classList.contains("piweb-macos-shell")) return;
  // SAFETY: WKWebView 只在 window.webkit.messageHandlers 上暴露原生桥接，DOM 类型里没有该字段
  const w = window as Window & {
    webkit?: { messageHandlers?: { piwebWindowDrag?: WindowDragBridge } };
  };
  const bridge = w.webkit?.messageHandlers?.piwebWindowDrag;
  if (!bridge) return;

  document.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.defaultPrevented) return;
    if (e.clientY > DRAG_BAND_HEIGHT) return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.closest(INTERACTIVE_SELECTOR)) return;
    e.preventDefault();
    // 双击顶部空白区域（原系统标题栏位置）缩放窗口，与 macOS 标题栏双击行为一致
    if (e.detail >= 2) {
      bridge.postMessage({ action: "zoom" });
      return;
    }
    bridge.postMessage(null);
  });
}
