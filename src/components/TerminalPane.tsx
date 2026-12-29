import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { isCoarsePointer } from "../appHelpers";
import { useT } from "../i18n";
import { THEME_CHANGE_EVENT, TERMINAL_FONT_SIZE_DEFAULT } from "../stationPrefs";
import { SelectionQuoteButton, placeSelectionQuote, type SelectionQuotePopup } from "./SelectionQuote";

interface TerminalPaneProps {
  cwd: string | null;
  active: boolean;
  /** 框选终端输出后引用到输入框 */
  onQuote?: (text: string) => void;
  /** 终端字号（px），变更时自动重排 */
  fontSize?: number;
  /** 同一 cwd 下多个终端的稳定槽位标识，用于 sessionStorage 分别恢复各自的保活 PTY */
  slotId?: string;
  /** 命令式句柄：外层关闭终端标签时调用 close() 销毁该终端的 PTY */
  ref?: Ref<TerminalPaneHandle>;
}

export interface TerminalPaneHandle {
  /** 显式关闭该终端：通知后端销毁 PTY 并清理本地恢复记录 */
  close(): void;
}

/** 终端保活恢复键：带槽位时按终端分别记录，不带时沿用旧单终端键 */
function termIdKey(cwd: string, slotId?: string) {
  return slotId ? `piweb.termId.${cwd}.${slotId}` : `piweb.termId.${cwd}`;
}

type ConnStatus = "idle" | "connecting" | "connected" | "exited" | "error";

type ServerMsg =
  | { type: "ready"; id: string; cwd: string; shell: string; cols: number; rows: number; reconnected?: boolean; exited?: boolean; exitCode?: number | null }
  | { type: "data"; data: string }
  | { type: "snapshot"; data: string; cols: number; rows: number }
  | { type: "resize"; cols: number; rows: number }
  | { type: "missing"; id?: string; message?: string }
  | { type: "exit"; exitCode?: number; signal?: number }
  | { type: "reset" }
  | { type: "error"; message: string };

const TERM_THEME_LIGHT = {
  background: "#ffffff",
  foreground: "#1f2328",
  cursor: "#1f2328",
  cursorAccent: "#ffffff",
  selectionBackground: "#cfe0ff",
  selectionForeground: "#1f2328",
  black: "#1f2328",
  red: "#cf222e",
  green: "#116329",
  yellow: "#4d2d00",
  blue: "#0969da",
  magenta: "#8250df",
  cyan: "#1b7c83",
  white: "#6e7781",
  brightBlack: "#57606a",
  brightRed: "#fa5252",
  brightGreen: "#37b24d",
  brightYellow: "#f59f00",
  brightBlue: "#1c7ed6",
  brightMagenta: "#ae3ec9",
  brightCyan: "#0ca678",
  brightWhite: "#868e96",
};

const TERM_THEME_DARK = {
  ...TERM_THEME_LIGHT,
  background: "#1e1f24",
  foreground: "#e6e8ec",
  cursor: "#e6e8ec",
  cursorAccent: "#1e1f24",
  selectionBackground: "#3b4c68",
  selectionForeground: "#e6e8ec",
  black: "#1e1f24",
  red: "#ff7b72",
  green: "#4ade80",
  yellow: "#fbbf24",
  blue: "#7cb0ff",
  magenta: "#d2a8ff",
  cyan: "#56d4dd",
  white: "#b1bac4",
  brightBlack: "#8b949e",
  brightRed: "#ffa198",
  brightGreen: "#86efac",
  brightYellow: "#fcd34d",
  brightBlue: "#93c5fd",
  brightMagenta: "#d2a8ff",
  brightCyan: "#7ee8f0",
  brightWhite: "#f0f6fc",
};

const TERM_THEMES: Record<string, typeof TERM_THEME_LIGHT> = {
  light: TERM_THEME_LIGHT,
  dark: TERM_THEME_DARK,
  paper: {
    ...TERM_THEME_LIGHT,
    background: "#f4f2ec",
    foreground: "#353330",
    cursor: "#353330",
    cursorAccent: "#f4f2ec",
    selectionBackground: "#e3dfd2",
    selectionForeground: "#353330",
  },
  sepia: {
    ...TERM_THEME_LIGHT,
    background: "#f6f1e6",
    foreground: "#3b342a",
    cursor: "#3b342a",
    cursorAccent: "#f6f1e6",
    selectionBackground: "#e3d7bd",
    selectionForeground: "#3b342a",
    red: "#b83227",
    green: "#2f7031",
    yellow: "#92560a",
    blue: "#1d5fa8",
    magenta: "#7a3e9d",
    cyan: "#1b6b70",
  },
  sage: {
    ...TERM_THEME_LIGHT,
    background: "#e6efe3",
    foreground: "#28392c",
    cursor: "#28392c",
    cursorAccent: "#e6efe3",
    selectionBackground: "#c6d9c3",
    selectionForeground: "#28392c",
    red: "#b33128",
    green: "#267336",
    yellow: "#8a5a0b",
    blue: "#1f6391",
    magenta: "#6b3d8f",
    cyan: "#1b6b70",
  },
  mist: {
    ...TERM_THEME_LIGHT,
    background: "#ebf1f7",
    foreground: "#2c3947",
    cursor: "#2c3947",
    cursorAccent: "#ebf1f7",
    selectionBackground: "#cdd9e6",
    selectionForeground: "#2c3947",
  },
  dim: {
    ...TERM_THEME_DARK,
    background: "#262523",
    foreground: "#d8d1c5",
    cursor: "#d8d1c5",
    cursorAccent: "#262523",
    selectionBackground: "#43413b",
    selectionForeground: "#efeae0",
    black: "#3a3834",
    red: "#e8928a",
    green: "#8fc98f",
    yellow: "#dfb56b",
    blue: "#8ab4e8",
    magenta: "#c4a7e7",
    cyan: "#7fc4c9",
    white: "#cfc8bc",
    brightBlack: "#8a8377",
    brightRed: "#f2a9a1",
    brightGreen: "#a8dba8",
    brightYellow: "#ecc887",
    brightBlue: "#a6c8f2",
    brightMagenta: "#d5bdef",
    brightCyan: "#9ad4d8",
    brightWhite: "#efeae0",
  },
};

function currentTermTheme() {
  const el = document.documentElement;
  return (
    TERM_THEMES[el.dataset.theme ?? ""] ??
    (el.dataset.scheme === "dark" ? TERM_THEME_DARK : TERM_THEME_LIGHT)
  );
}

/** 终端字体族复用 CSS 令牌 --font-terminal，保证与全站等宽字体一致 */
function terminalFontFamily() {
  const value = getComputedStyle(document.documentElement).getPropertyValue("--font-terminal").trim();
  return value || "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
}

const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 15000];

/** 根据 xterm 选区计算引用浮层（文本 + 视口内位置）；无选区或不可见时返回 null */
function termQuotePopup(term: Terminal): SelectionQuotePopup | null {
  const text = term.getSelection();
  if (!text.trim()) return null;
  const pos = term.getSelectionPosition();
  const screen = term.element?.querySelector<HTMLElement>(".xterm-screen");
  if (!pos || !screen) return null;
  const rect = screen.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  // 终端面板收起或被遮挡时屏幕矩形会在视口外，不显示浮层
  if (
    rect.right <= 0 ||
    rect.left >= window.innerWidth ||
    rect.bottom <= 0 ||
    rect.top >= window.innerHeight
  ) {
    return null;
  }
  const cols = Math.max(term.cols, 1);
  const rows = Math.max(term.rows, 1);
  const cellW = rect.width / cols;
  const cellH = rect.height / rows;
  const viewportY = term.buffer.active.viewportY;
  const rowA = pos.start.y - viewportY;
  const rowB = pos.end.y - viewportY;
  const topRow = Math.min(rowA, rowB);
  const bottomRow = Math.max(rowA, rowB);
  if (bottomRow < 0 || topRow > rows - 1) return null;
  const clampedTop = Math.max(0, Math.min(rows - 1, topRow));
  const clampedBottom = Math.max(0, Math.min(rows - 1, bottomRow));
  const colMin = Math.min(pos.start.x, pos.end.x);
  const colMax = Math.max(pos.start.x, pos.end.x);
  const centerX =
    topRow === bottomRow
      ? rect.left + ((colMin + Math.max(colMax, colMin + 1)) / 2) * cellW
      : rect.left + rect.width / 2;
  const topY = rect.top + clampedTop * cellH;
  const bottomY = rect.top + (clampedBottom + 1) * cellH;
  return { text, ...placeSelectionQuote(centerX, topY, bottomY) };
}

export function TerminalPane({ cwd, active, onQuote, fontSize = TERMINAL_FONT_SIZE_DEFAULT, slotId, ref }: TerminalPaneProps) {
  const tr = useT();
  const trRef = useRef(tr);
  trRef.current = tr;
  const cwdRef = useRef(cwd);
  cwdRef.current = cwd;

  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const termIdRef = useRef<string | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef(0);
  const sessionGenRef = useRef(0);
  const disposedSessionRef = useRef(false);
  const restartOnConnectRef = useRef(false);
  const hasConnectedOnceRef = useRef(false);
  const fatalRef = useRef(false);

  const [status, setStatus] = useState<ConnStatus>("idle");
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [quotePopup, setQuotePopup] = useState<SelectionQuotePopup | null>(null);
  const onQuoteRef = useRef(onQuote);
  onQuoteRef.current = onQuote;
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  /** 根据终端选区同步划选引用浮层（选区变化/滚动/尺寸变化时调用） */
  function syncTermQuote(term: Terminal) {
    const next = onQuoteRef.current ? termQuotePopup(term) : null;
    setQuotePopup((prev) => {
      if (!prev && !next) return prev;
      if (prev && next && prev.text === next.text && prev.top === next.top && prev.left === next.left) return prev;
      return next;
    });
  }

  // xterm 重新选中完全相同的区间时不会触发 onSelectionChange（旧选区坐标缓存），
  // 因此鼠标/触摸选完后主动再同步一次，保证同一段输出可以反复框选引用
  function scheduleTermQuoteSync(term: Terminal | null = termRef.current) {
    if (!term) return;
    requestAnimationFrame(() => {
      if (termRef.current === term) syncTermQuote(term);
    });
  }

  function clearReconnectTimer() {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }

  // 关闭当前 socket（可选关闭整个 xterm 会话），不通知后端杀 PTY（后端有断线保活期）
  function closeSocket() {
    const ws = wsRef.current;
    wsRef.current = null;
    if (!ws) return;
    (ws as WebSocket & { __closedByUs?: boolean }).__closedByUs = true;
    try {
      ws.close();
    } catch (e) {
      void e;
    }
  }

  function teardownSession() {
    sessionGenRef.current += 1;
    disposedSessionRef.current = true;
    clearReconnectTimer();
    closeSocket();
    const term = termRef.current;
    termRef.current = null;
    fitRef.current = null;
    if (term) {
      try {
        term.dispose();
      } catch (e) {
      void e;
    }
    }
    if (hostRef.current) hostRef.current.innerHTML = "";
  }

  function scheduleReconnect(targetCwd: string, gen: number) {
    if (disposedSessionRef.current || sessionGenRef.current !== gen) return;
    clearReconnectTimer();
    const idx = Math.min(reconnectAttemptRef.current, RECONNECT_DELAYS_MS.length - 1);
    const delay = RECONNECT_DELAYS_MS[idx];
    reconnectAttemptRef.current += 1;
    setStatus("connecting");
    setErrorMsg(null);
    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null;
      if (disposedSessionRef.current || sessionGenRef.current !== gen) return;
      openSocket(targetCwd, gen);
    }, delay);
  }

  function openSocket(targetCwd: string, gen: number) {
    if (disposedSessionRef.current || sessionGenRef.current !== gen) return;
    const term = termRef.current;
    const fit = fitRef.current;
    if (!term || !fit) return;

    closeSocket();
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const params = new URLSearchParams({
      cwd: targetCwd,
      cols: String(term.cols),
      rows: String(term.rows),
    });
    const resumeId = termIdRef.current;
    if (resumeId) {
      params.set("id", resumeId);
      params.set("strict", "1");
    }
    const ws = new WebSocket(`${proto}//${window.location.host}/api/terminal?${params.toString()}`);
    wsRef.current = ws;

    const send = (payload: unknown) => {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify(payload));
        } catch (e) {
      void e;
    }
      }
    };

    ws.onmessage = (ev: MessageEvent) => {
      if (sessionGenRef.current !== gen || wsRef.current !== ws || typeof ev.data !== "string") return;
      let msg: ServerMsg;
      try {
        msg = JSON.parse(ev.data) as ServerMsg;
      } catch {
        return;
      }
      if (msg.type === "ready") {
        termIdRef.current = msg.id;
        reconnectAttemptRef.current = 0;
        hasConnectedOnceRef.current = true;
        try {
          sessionStorage.setItem(termIdKey(targetCwd, slotId), msg.id);
        } catch (e) {
      void e;
    }
        setExitCode(msg.exitCode ?? null);
        setErrorMsg(null);
        setStatus(msg.exited ? "exited" : "connected");
        if (
          Number.isFinite(msg.cols) &&
          Number.isFinite(msg.rows) &&
          (term.cols !== msg.cols || term.rows !== msg.rows)
        ) {
          try {
            term.resize(msg.cols, msg.rows);
          } catch (e) {
      void e;
    }
        }
        if (restartOnConnectRef.current || !msg.reconnected) {
          // 主动重启 或 全新 PTY 时清掉旧画面
          term.reset();
        }
        if (restartOnConnectRef.current) {
          restartOnConnectRef.current = false;
          send({ type: "restart", cols: term.cols, rows: term.rows });
          return;
        }
        // 手机端不在 WS 异步回调里自动 focus：非用户手势聚焦会导致 iOS 软键盘不弹且后续点击难以再唤起
        if (!isCoarsePointer()) term.focus();
      } else if (msg.type === "snapshot") {
        term.reset();
        term.write(msg.data);
      } else if (msg.type === "data") {
        term.write(msg.data);
      } else if (msg.type === "resize") {
        if (term.cols !== msg.cols || term.rows !== msg.rows) {
          try {
            term.resize(msg.cols, msg.rows);
          } catch (e) {
      void e;
    }
        }
      } else if (msg.type === "missing") {
        fatalRef.current = true;
        termIdRef.current = null;
        try {
          sessionStorage.removeItem(termIdKey(targetCwd, slotId));
        } catch (e) {
      void e;
    }
        clearReconnectTimer();
        setStatus("exited");
        setExitCode(null);
        setErrorMsg(trRef.current("原终端已结束或已被回收，点击「重启」新建终端"));
      } else if (msg.type === "reset") {
        term.reset();
        setStatus("connecting");
        setExitCode(null);
        setErrorMsg(null);
      } else if (msg.type === "exit") {
        clearReconnectTimer();
        setStatus("exited");
        setExitCode(typeof msg.exitCode === "number" ? msg.exitCode : null);
        term.write(`\r\n\x1b[90m[${trRef.current("进程已退出")}${typeof msg.exitCode === "number" ? ` (${msg.exitCode})` : ""}]\x1b[0m\r\n`);
      } else if (msg.type === "error") {
        setStatus("error");
        setErrorMsg(msg.message);
      }
    };
    ws.onerror = () => {
      // 具体错误展示交给随后的 onclose / error 消息处理，避免误标终态
    };
    ws.onclose = () => {
      const closedByUs = Boolean((ws as WebSocket & { __closedByUs?: boolean }).__closedByUs) || wsRef.current !== ws;
      if (closedByUs || sessionGenRef.current !== gen || disposedSessionRef.current) return;
      if (wsRef.current === ws) wsRef.current = null;
      // 非「原终端已回收」终态才自动重连保活中的 PTY
      if (!fatalRef.current) {
        scheduleReconnect(targetCwd, gen);
      }
    };
  }

  function start(targetCwd: string) {
    teardownSession();
    disposedSessionRef.current = false;
    const gen = sessionGenRef.current;
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = "";
    reconnectAttemptRef.current = 0;
    hasConnectedOnceRef.current = false;
    restartOnConnectRef.current = false;
    fatalRef.current = false;

    // 当前标签页内刷新页面时，尝试找回该目录之前的保活终端
    let savedId: string | null = null;
    try {
      savedId = sessionStorage.getItem(termIdKey(targetCwd, slotId));
    } catch (e) {
      void e;
    }
    termIdRef.current = savedId;

    const term = new Terminal({
      cursorBlink: true,
      fontSize,
      fontFamily: terminalFontFamily(),
      lineHeight: 1.35,
      scrollback: 5000,
      theme: currentTermTheme(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    termRef.current = term;
    fitRef.current = fit;
    try {
      fit.fit();
    } catch (e) {
      void e;
    }

    term.onData((data) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: "input", data }));
        } catch (e) {
      void e;
    }
      }
    });
    term.onResize(({ cols, rows }) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: "resize", cols, rows }));
        } catch (e) {
      void e;
    }
      }
      syncTermQuote(term);
    });
    // 终端选区是 xterm 内部状态，不走 DOM selection，需单独监听并浮出引用按钮
    term.onSelectionChange(() => syncTermQuote(term));
    term.onScroll(() => syncTermQuote(term));

    setStatus("connecting");
    setExitCode(null);
    setErrorMsg(null);
    openSocket(targetCwd, gen);
  }

  // 切到其它页签时收起引用浮层（xterm 选区可能仍在，切回后按选区重新计算）
  useEffect(() => {
    if (!active) {
      setQuotePopup(null);
      return;
    }
    if (termRef.current) syncTermQuote(termRef.current);
  }, [active]);

  // 切换会话目录时断开本地连接（后端 PTY 进入保活期保留，不主动杀）；切到其它页签时保持连接
  // biome-ignore lint/correctness/useExhaustiveDependencies: 会话生命周期仅随 cwd 变化重置
  useEffect(() => {
    return () => {
      teardownSession();
      setQuotePopup(null);
      setStatus("idle");
      setExitCode(null);
      setErrorMsg(null);
    };
  }, [cwd]);

  // 应用切换浅/深色主题时同步切换 xterm 配色
  useEffect(() => {
    const sync = () => {
      if (termRef.current) termRef.current.options.theme = currentTermTheme();
    };
    window.addEventListener(THEME_CHANGE_EVENT, sync);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, sync);
  }, []);

  // 设置滑块拖动过程中实时预览终端字号（不更新 React 树），松手提交后由下方 effect 保持一致
  useEffect(() => {
    const onPreview = (event: Event) => {
      const next = (event as CustomEvent<{ fontSize?: number }>).detail?.fontSize;
      const term = termRef.current;
      if (typeof next !== "number" || !term || term.options.fontSize === next) return;
      term.options.fontSize = next;
      try {
        fitRef.current?.fit();
      } catch (e) {
        void e;
      }
    };
    window.addEventListener("piweb:terminal-font-preview", onPreview);
    return () => window.removeEventListener("piweb:terminal-font-preview", onPreview);
  }, []);

  // 调整终端字号后同步 xterm 并重新适配列数/行数
  useEffect(() => {
    const term = termRef.current;
    if (!term || term.options.fontSize === fontSize) return;
    term.options.fontSize = fontSize;
    try {
      fitRef.current?.fit();
    } catch (e) {
      void e;
    }
  }, [fontSize]);

  // 首次切到终端页签时才创建 PTY，避免为每个会话启动 shell
  // biome-ignore lint/correctness/useExhaustiveDependencies: 仅在激活状态或 cwd 变化时启动/聚焦
  useEffect(() => {
    if (!active || !cwd) return;
    if (!termRef.current) {
      start(cwd);
      return;
    }
    const raf = requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
      } catch (e) {
      void e;
    }
      if (!isCoarsePointer()) termRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [active, cwd]);

  // 面板宽度或窗口变化时重新适配终端尺寸
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!termRef.current) return;
        if (host.clientWidth < 20 || host.clientHeight < 20) return;
        try {
          fitRef.current?.fit();
        } catch (e) {
      void e;
    }
      });
    });
    ro.observe(host);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);

  function close() {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: "kill" }));
      } catch (e) {
        void e;
      }
    }
    const targetCwd = cwdRef.current;
    if (targetCwd) {
      try {
        sessionStorage.removeItem(termIdKey(targetCwd, slotId));
      } catch (e) {
        void e;
      }
    }
    teardownSession();
  }

  useImperativeHandle(ref, () => ({ close }), []);

  function restart() {
    if (!cwd) return;
    fatalRef.current = false;
    setErrorMsg(null);
    if (termRef.current && wsRef.current?.readyState === WebSocket.OPEN) {
      clearReconnectTimer();
      wsRef.current.send(JSON.stringify({ type: "restart", cols: termRef.current.cols, rows: termRef.current.rows }));
      return;
    }
    restartOnConnectRef.current = true;
    clearReconnectTimer();
    setStatus("connecting");
    setErrorMsg(null);
    setExitCode(null);
    if (!termRef.current) {
      start(cwd);
      return;
    }
    openSocket(cwd, sessionGenRef.current);
  }

  function clearScreen() {
    const term = termRef.current;
    if (!term) return;
    term.write("\x1b[2J\x1b[3J\x1b[H");
    term.focus();
  }

  const statusLabel =
    status === "connected"
      ? tr("已连接")
      : status === "connecting"
        ? (hasConnectedOnceRef.current && !errorMsg ? tr("连接断开，正在重连…") : tr("正在连接…"))
        : status === "exited"
          ? tr("进程已退出")
          : status === "error"
            ? tr("连接异常")
            : "";

  const stateText =
    status === "error"
      ? (errorMsg ?? statusLabel)
      : status === "exited"
        ? (errorMsg ?? tr("已退出 {code}", { code: exitCode ?? "" }))
        : statusLabel;

  return (
    <div className={`pane terminal-pane ${active ? "active" : ""}`}>
      <div className="term-toolbar">
        <span className={`term-dot ${status}`} title={statusLabel} />
        <span className="term-cwd" title={cwd ?? ""}>
          {cwd ?? tr("未选择会话")}
        </span>
        {stateText && (
          <span className="term-state" title={errorMsg ?? stateText}>
            {stateText}
          </span>
        )}
        <button
          type="button"
          className="term-btn"
          onClick={restart}
          disabled={!cwd}
          title={tr("重启终端")}
        >
          {tr("重启")}
        </button>
        <button
          type="button"
          className="term-btn"
          onClick={clearScreen}
          disabled={!cwd || status === "idle"}
          title={tr("清屏")}
        >
          {tr("清屏")}
        </button>
      </div>
      <div
        className="term-body"
        onMouseUp={() => scheduleTermQuoteSync()}
        onTouchStart={(e) => {
          const t = e.touches[0];
          touchStartRef.current = t ? { x: t.clientX, y: t.clientY } : null;
        }}
        onTouchEnd={(e) => {
          scheduleTermQuoteSync();
          if (!isCoarsePointer() || status === "exited") return;
          const start = touchStartRef.current;
          const t = e.changedTouches[0];
          touchStartRef.current = null;
          if (!start || !t) return;
          // 轻点（非滑屏滚动）时在手势回调内同步聚焦隐藏输入框，确保手机弹出软键盘
          if (Math.hypot(t.clientX - start.x, t.clientY - start.y) < 12) {
            termRef.current?.focus();
          }
        }}
      >
        <div ref={hostRef} className="term-host" />
        {!cwd && (
          <div className="empty">{tr("选择一个会话后可在此打开终端")}</div>
        )}
        {quotePopup && onQuote && (
          <SelectionQuoteButton
            popup={quotePopup}
            showKbd={false}
            onQuote={() => {
              const text = quotePopup.text;
              setQuotePopup(null);
              termRef.current?.clearSelection();
              onQuote(text);
            }}
          />
        )}
      </div>
    </div>
  );
}
