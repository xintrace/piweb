import { lazy, Suspense, useEffect, useRef, useState, type ComponentType, type CSSProperties } from "react";
import { fsList, gitDiff, gitStatus, type FsEntry, type GitStatus } from "../api";

const FileViewer = lazy(() => import("./FileViewer").then((m) => ({ default: m.FileViewer })));
const TerminalPane = lazy(() => import("./TerminalPane").then((m) => ({ default: m.TerminalPane })));
import {
  ArrowUpIcon,
  CloseIcon,
  DiffIcon,
  FolderIcon,
  PanelRightIcon,
  TerminalIcon,
  type IconProps,
} from "./Icons";
import { useT } from "../i18n";
import { STATION_KEYS, TERMINAL_FONT_SIZE_DEFAULT } from "../stationPrefs";
import {
  closeFileTab,
  fileTabId,
  openFileTab,
  PanelViewStateStore,
  type PanelFileTab,
  type PanelLocate,
} from "../contextPanelViewState";
import { FileTypeIcon } from "./FileTypeIcon";
import { SelectionQuoteButton, useDomSelectionQuote } from "./SelectionQuote";
import { useRevealInFinderMenu } from "./RevealInFinderMenu";

type TabId = "files" | "diff" | "terminal";

const TABS: { id: TabId; label: string; icon: ComponentType<IconProps> }[] = [
  { id: "files", label: "文件", icon: FolderIcon },
  { id: "diff", label: "Diff", icon: DiffIcon },
  { id: "terminal", label: "终端", icon: TerminalIcon },
];

interface FileRowProps {
  name: string;
  path: string;
  dir?: boolean;
  tag?: string;
  active?: boolean;
  onOpen: (path: string) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}

function FileRow({ name, path, dir, tag, active, onOpen, onContextMenu }: FileRowProps) {
  return (
    <button
      type="button"
      className={`file-row ${active ? "active" : ""}`}
      onClick={() => onOpen(path)}
      onContextMenu={onContextMenu}
    >
      <span className="file-icon">
        {dir ? <FolderIcon size={14} /> : <FileTypeIcon path={name} size={14} />}
      </span>
      <span className="file-name">
        {dir ? `${name}/` : name}
      </span>
      {tag && <span className="tag">{tag}</span>}
    </button>
  );
}

interface ContextPanelProps {
  open: boolean;
  cwd: string | null;
  /** 当前会话 id：用于按会话隔离并恢复右侧面板打开的文件 */
  sessionKey?: string | null;
  /** 草稿 id -> 正式会话 id 的别名表：草稿转正后继承原文件查看状态 */
  sessionAliases?: ReadonlyMap<string, string>;
  /** 外部请求在右侧面板打开指定文件（如消息流末尾点击编辑过的文件、会话里的 file:// 链接） */
  openRequest?: { path: string; cwd: string; line?: number; endLine?: number; tick: number } | null;
  /** 收起右侧面板（保留主区左上角开关的同时，在面板内也提供收起入口） */
  onClose?: () => void;
  /** 框选代码/终端输出后引用到输入框 */
  onQuote?: (text: string) => void;
  /** 终端字号（px） */
  terminalFontSize?: number;
}

const PANEL_WIDTH_KEY = STATION_KEYS.panelWidth;
const PANEL_MIN_WIDTH = 220;
const PANEL_MAX_WIDTH = 720;
const PANEL_DEFAULT_WIDTH = 300;

function clampPanelWidth(width: number) {
  const max = Math.max(
    PANEL_MIN_WIDTH,
    Math.min(PANEL_MAX_WIDTH, window.innerWidth - 320),
  );
  return Math.min(max, Math.max(PANEL_MIN_WIDTH, Math.round(width)));
}

function diffLineClass(line: string): string {
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return "ctx";
}

function fileNameOf(path: string): string {
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  const idx = trimmed.lastIndexOf("/");
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

/** 读取基准目录与当前会话 cwd 相同时用 null 表示，避免同一文件因来源不同重复开标签页 */
function normalizeViewerCwd(viewerCwd: string | null, sessionCwd: string | null): string | null {
  return viewerCwd && (!sessionCwd || viewerCwd !== sessionCwd) ? viewerCwd : null;
}

function readPanelWidth() {
  try {
    const n = Number(localStorage.getItem(PANEL_WIDTH_KEY));
    if (Number.isFinite(n) && n >= PANEL_MIN_WIDTH && n <= PANEL_MAX_WIDTH) {
      return clampPanelWidth(n);
    }
  } catch {
    /* 本地存储不可用时忽略 */
  }
  return PANEL_DEFAULT_WIDTH;
}

export function ContextPanel({ open, cwd, sessionKey = null, sessionAliases, openRequest = null, onClose, onQuote, terminalFontSize = TERMINAL_FONT_SIZE_DEFAULT }: ContextPanelProps) {
  const tr = useT();
  const { openRevealMenu, menuElement: revealMenu } = useRevealInFinderMenu();
  const [width, setWidth] = useState<number>(readPanelWidth);
  const [tab, setTab] = useState<TabId>("files");
  // 首次切到终端页签才加载 xterm 模块，之后保持挂载以保留终端会话
  const [terminalSeen, setTerminalSeen] = useState(false);
  useEffect(() => {
    if (tab === "terminal") setTerminalSeen(true);
  }, [tab]);
  // 窗口变窄时同步收缩，避免挤压主区
  useEffect(() => {
    const onResize = () => setWidth((w) => clampPanelWidth(w));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const [dir, setDir] = useState("");
  const [entries, setEntries] = useState<FsEntry[] | null>(null);
  const [fsError, setFsError] = useState<string | null>(null);
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [diffPath, setDiffPath] = useState<string | null>(null);
  /** 打开的文件标签页（按打开顺序），可同时打开多个文件 */
  const [fileTabs, setFileTabs] = useState<PanelFileTab[]>([]);
  /** 当前激活的标签页 id；null 表示正在查看文件列表 */
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const tabScrollRef = useRef<HTMLDivElement>(null);
  const diffViewRef = useRef<HTMLDivElement>(null);
  const {
    popup: diffQuotePopup,
    capture: captureDiffQuote,
    clear: clearDiffQuote,
    apply: applyDiffQuote,
  } = useDomSelectionQuote({ root: diffViewRef, onQuote });

  // 切换文件/标签/会话时清掉残留的划选引用浮层
  useEffect(() => {
    clearDiffQuote();
  }, [diffPath, tab, cwd, clearDiffQuote]);

  // 切换会话（或同会话内 cwd 改变）时保存旧会话查看状态并恢复目标会话的，避免同项目会话间串文件
  const storeRef = useRef<PanelViewStateStore | null>(null);
  storeRef.current ??= new PanelViewStateStore();
  const [prevScope, setPrevScope] = useState<{ sessionKey: string | null; cwd: string | null }>({ sessionKey, cwd });
  if (prevScope.sessionKey !== sessionKey || prevScope.cwd !== cwd) {
    if (prevScope.sessionKey !== sessionKey) {
      storeRef.current.save(prevScope.sessionKey, prevScope.cwd, { dir, diffPath, tabs: fileTabs, activeKey });
    }
    setPrevScope({ sessionKey, cwd });
    const saved = prevScope.sessionKey !== sessionKey
      ? storeRef.current.lookup(sessionKey, cwd, sessionAliases)
      : null;
    setDir(saved?.dir ?? "");
    setDiffPath(saved?.diffPath ?? null);
    setFileTabs(saved?.tabs ?? []);
    setActiveKey(saved?.activeKey ?? null);
    setDiff(null);
  }

  /** 打开文件：已打开则激活对应标签页并更新定位，否则在末尾追加新标签页 */
  function openFile(path: string, viewerCwd: string | null, locate: PanelLocate | null) {
    const base = normalizeViewerCwd(viewerCwd, cwd);
    setFileTabs((prev) => openFileTab(prev, { path, viewerCwd: base, locate }).tabs);
    setActiveKey(fileTabId(path, base));
    setTab("files");
  }

  // 外部请求：切到文件页签并打开（或激活）指定文件
  useEffect(() => {
    if (!openRequest) return;
    openFile(
      openRequest.path,
      openRequest.cwd,
      openRequest.line
        ? { line: openRequest.line, endLine: openRequest.endLine, tick: openRequest.tick }
        : null,
    );
  }, [openRequest?.tick]);

  // 打开文件后把查看器滚动到可见位置
  useEffect(() => {
    if (!openRequest) return;
    const raf = requestAnimationFrame(() => {
      viewerRef.current?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(raf);
  }, [openRequest?.tick, activeKey]);

  // 激活/新建标签页时将其横向滚入标签栏可视区，避免打开长文件名后看不到当前标签
  useEffect(() => {
    const scroller = tabScrollRef.current;
    const el = scroller?.querySelector<HTMLElement>(".file-tab.active");
    if (!scroller || !el) return;
    const sr = scroller.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    if (er.left < sr.left) scroller.scrollLeft -= sr.left - er.left;
    else if (er.right > sr.right) scroller.scrollLeft += er.right - sr.right;
  }, [activeKey, fileTabs.length]);

  // 目录内容
  useEffect(() => {
    if (!cwd) return;
    let alive = true;
    fsList(cwd, dir)
      .then((list) => {
        if (alive) {
          setEntries(list);
          setFsError(null);
        }
      })
      .catch((e: unknown) => {
        if (alive) {
          setEntries([]);
          setFsError(String(e));
        }
      });
    return () => {
      alive = false;
    };
  }, [cwd, dir]);

  // git 状态
  useEffect(() => {
    if (!cwd) return;
    let alive = true;
    gitStatus(cwd)
      .then((s) => {
        if (alive) setStatus(s);
      })
      .catch(() => {
        if (alive) setStatus(null);
      });
    return () => {
      alive = false;
    };
  }, [cwd]);

  // diff 内容
  useEffect(() => {
    if (!cwd || tab !== "diff" || !diffPath) return;
    let alive = true;
    gitDiff(cwd, diffPath)
      .then((d) => {
        if (alive) setDiff(d);
      })
      .catch(() => {
        if (alive) setDiff("");
      });
    return () => {
      alive = false;
    };
  }, [cwd, tab, diffPath]);

  function startResize(e: React.PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    let lastW = startW;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    const onMove = (ev: PointerEvent) => {
      // 面板贴在右侧，向左拖动时宽度增加
      lastW = clampPanelWidth(startW + (startX - ev.clientX));
      setWidth(lastW);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      try {
        localStorage.setItem(PANEL_WIDTH_KEY, String(lastW));
      } catch {
        /* 本地存储不可用时忽略 */
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function resetWidth() {
    setWidth(PANEL_DEFAULT_WIDTH);
    try {
      localStorage.setItem(PANEL_WIDTH_KEY, String(PANEL_DEFAULT_WIDTH));
    } catch {
      /* 本地存储不可用时忽略 */
    }
  }

  function openRow(path: string, isDir: boolean) {
    if (isDir) {
      setDir(path);
      // 进入目录时回到文件列表，已打开的文件标签页仍保留在顶部
      setActiveKey(null);
      return;
    }
    openFile(path, null, null);
  }

  function closeTab(key: string) {
    const result = closeFileTab(fileTabs, activeKey, key);
    setFileTabs(result.tabs);
    setActiveKey(result.activeKey);
  }

  // 绝对路径不在当前 cwd 内时（如另一个项目的文件），用根目录作为读取基准
  const cwdPrefix = cwd ? (cwd.endsWith("/") ? cwd : `${cwd}/`) : "";
  const tabBase = (t: PanelFileTab) =>
    t.viewerCwd ?? (cwd && t.path.startsWith("/") && !t.path.startsWith(cwdPrefix) ? "/" : cwd);
  const activeTab = activeKey ? fileTabs.find((t) => fileTabId(t.path, t.viewerCwd) === activeKey) ?? null : null;
  const viewerBase = activeTab ? tabBase(activeTab) : cwd;

  const parentDir = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "";
  const changedFiles = status && status.files && typeof status.files === "object" ? Object.entries(status.files) : [];
  const currentDiffFile = diffPath ?? (changedFiles[0]?.[0] ?? null);

  return (
    <aside
      className={`panel ${open ? "open" : ""}`}
      style={{ "--panel-w": `${width}px` } as CSSProperties}
      aria-label={tr("上下文面板")}
      aria-hidden={!open}
      inert={!open}
    >
      <hr
        className="panel-resizer"
        aria-orientation="vertical"
        aria-label={tr("调整右侧边栏宽度")}
        onPointerDown={startResize}
        onDoubleClick={resetWidth}
        title={tr("拖拽调整宽度，双击复位")}
      />
      <div className="panel-head">
        <div className="tabs">
          {TABS.map((t) => {
            const TabIcon = t.icon;
            return (
              <button
                type="button"
                key={t.id}
                className={`tab ${tab === t.id ? "active" : ""}`}
                onClick={() => setTab(t.id)}
              >
                <TabIcon size={14} />
                {tr(t.label)}
                {t.id === "diff" && changedFiles.length > 0 && (
                  <span className="tab-count">{changedFiles.length}</span>
                )}
              </button>
            );
          })}
        </div>
        {onClose && (
          <button
            type="button"
            className="icon-btn sm panel-close"
            aria-label={tr("收起文件面板")}
            title={tr("收起文件面板")}
            onClick={onClose}
          >
            <PanelRightIcon size={14} />
          </button>
        )}
      </div>
      <div className="panel-body">
        {tab === "files" && (
          <div className={`pane active pane-files ${activeTab && cwd ? "pane-viewer" : ""}`}>
            {fileTabs.length > 0 && (
              <div className="file-tabbar">
                <button
                  type="button"
                  className={`file-tabbar-list ${activeTab ? "" : "active"}`}
                  aria-label={tr("文件列表")}
                  title={tr("文件列表")}
                  onClick={() => setActiveKey(null)}
                >
                  <FolderIcon size={12} />
                </button>
                <div className="file-tabs-scroll" ref={tabScrollRef} role="tablist" aria-label={tr("打开的文件")}>
                  {fileTabs.map((t) => {
                    const key = fileTabId(t.path, t.viewerCwd);
                    const active = key === activeKey;
                    const name = fileNameOf(t.path);
                    return (
                      <div key={key} className={`file-tab ${active ? "active" : ""}`}>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={active}
                          className="file-tab-main"
                          title={t.path}
                          onClick={() => setActiveKey(key)}
                          onMouseDown={(e) => {
                            // 阻止中键按下触发浏览器自动滚动
                            if (e.button === 1) e.preventDefault();
                          }}
                          onAuxClick={(e) => {
                            if (e.button === 1) {
                              e.preventDefault();
                              closeTab(key);
                            }
                          }}
                          onContextMenu={(e) => openRevealMenu(e, tabBase(t), t.path)}
                        >
                          <FileTypeIcon path={t.path} size={12} />
                          <span className="file-tab-name">{name}</span>
                        </button>
                        <button
                          type="button"
                          className="file-tab-close"
                          aria-label={tr("关闭 {name}", { name })}
                          title={tr("关闭")}
                          onClick={() => closeTab(key)}
                        >
                          <CloseIcon size={10} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            {activeTab && cwd ? (
              <div ref={viewerRef} className="viewer-host">
                <Suspense fallback={<div className="empty">{tr("加载中…")}</div>}>
                  <FileViewer
                    key={`${sessionKey ?? ""}:${viewerBase ?? cwd}:${activeTab.path}`}
                    cwd={viewerBase ?? cwd}
                    path={activeTab.path}
                    locate={activeTab.locate}
                    onQuote={onQuote}
                  />
                </Suspense>
              </div>
            ) : (
              <div className="files-content">
                {!cwd && <div className="empty">{tr("未选择会话")}</div>}
                {cwd && (
                  <>
                    <div className="path-bar">
                      {dir ? (
                        <button type="button" className="path-up" onClick={() => setDir(parentDir)} aria-label={tr("上一级")}>
                          <ArrowUpIcon size={12} />
                        </button>
                      ) : (
                        <span className="path-root">/</span>
                      )}
                      <span className="path-text">{dir || "."}</span>
                    </div>
                    {fsError && <div className="empty">{fsError}</div>}
                    {!fsError &&
                      entries?.map((e) => (
                        <FileRow
                          key={e.name}
                          name={e.name}
                          path={dir ? `${dir}/${e.name}` : e.name}
                          dir={e.dir}
                          tag={status?.files[dir ? `${dir}/${e.name}` : e.name]}
                          onOpen={(p) => openRow(p, e.dir)}
                          onContextMenu={(ev) => openRevealMenu(ev, cwd, dir ? `${dir}/${e.name}` : e.name)}
                        />
                      ))}
                    {entries && entries.length === 0 && <div className="empty">{tr("空目录")}</div>}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {tab === "diff" && (
          <div className="pane active">
            {!cwd && <div className="empty">{tr("未选择会话")}</div>}
            {cwd && changedFiles.length === 0 && (
              <div className="empty">{tr("工作区干净{branch}", { branch: status?.branch ? tr("（{branch}）", { branch: status.branch }) : "" })}</div>
            )}
            {cwd && changedFiles.length > 0 && (
              <>
                <div className="change-list">
                  {changedFiles.map(([p, code]) => (
                    <button
                      type="button"
                      key={p}
                      className={`change-row ${diffPath === p ? "active" : ""}`}
                      onContextMenu={(ev) => openRevealMenu(ev, cwd, p)}
                      onClick={() => {
                        setDiffPath(p);
                        setDiff(null);
                      }}
                    >
                      <span className="change-code">{code}</span>
                      <span className="file-icon"><FileTypeIcon path={p} size={14} /></span>
                      <span className="change-path">{p}</span>
                    </button>
                  ))}
                </div>
                <div className="diff-head">
                  <span>{currentDiffFile}</span>
                </div>
                <div
                  className="diff-view"
                  ref={diffViewRef}
                  onMouseUp={captureDiffQuote}
                  onKeyUp={captureDiffQuote}
                  onScroll={clearDiffQuote}
                >
                  {diff === null && <div className="empty">{tr("加载中…")}</div>}
                  {diff !== null && diff.trim() === "" && <div className="empty">{tr("无差异")}</div>}
                  {diff !== null &&
                    diff.trim() !== "" &&
                    diff.split("\n").map((line, i) => (
                      <div key={i} className={`diff-line ${diffLineClass(line)}`}>
                        {line}
                      </div>
                    ))}
                </div>
                {diffQuotePopup && onQuote && (
                  <SelectionQuoteButton popup={diffQuotePopup} onQuote={applyDiffQuote} />
                )}
              </>
            )}
          </div>
        )}

        {terminalSeen && (
          <Suspense fallback={<div className="empty">{tr("加载中…")}</div>}>
            <TerminalPane cwd={cwd} active={tab === "terminal"} onQuote={onQuote} fontSize={terminalFontSize} />
          </Suspense>
        )}

      </div>
      {revealMenu}
    </aside>
  );
}
