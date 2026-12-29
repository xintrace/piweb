import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { installMacShellWindowDrag } from "./desktopShell";
import { WatchPage } from "./components/WatchPage";
import "highlight.js/styles/github.css";
import "./hljs-dark.css";
import "./styles.css";

// 只读围观链接（/watch/<token> 或 Radius 免账号邀请转发到 /_piweb/invite/<token>）走独立页面，完全不挂载主 App
const isWatchRoute =
  window.location.pathname.startsWith("/watch/") || window.location.pathname.startsWith("/_piweb/invite/");

// 在 Radius shell iframe 内打开时，主动发 pi-shell ready，避免外壳 8 秒遮罩提示「This Pi is taking a while」
if (window.parent !== window) {
  const announceReady = () => {
    try {
      window.parent.postMessage({ channel: "pi-shell", type: "ready", version: 1 }, "*");
    } catch {
      // 跨源 postMessage 失败不影响页面自身功能
    }
  };
  announceReady();
  window.setTimeout(announceReady, 400);
}

installMacShellWindowDrag();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      {isWatchRoute ? <WatchPage /> : <App />}
    </ErrorBoundary>
  </StrictMode>,
);
