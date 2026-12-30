import { lazy, Suspense, useEffect, useRef, useState, type ComponentType, type CSSProperties } from "react";
import { fsList, gitStatus, type FsEntry, type GitStatus } from "../api";
import { ContextStructurePane } from "./ContextStructurePane";
import type { RawEntry, UsageTotals } from "../types";

const FileViewer = lazy(() => import("./FileViewer").then((m) => ({ default: m.FileViewer })));
const TerminalPanel = lazy(() => import("./TerminalPanel").then((m) => ({ default: m.TerminalPanel })));
import {
  ArrowUpIcon,
  CheckIcon,
  CloseIcon,
  DiffIcon,
  FolderIcon,
  LayersIcon,
  MoreIcon,
  PanelRightIcon,
  PlusIcon,
  RefreshIcon,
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
  type PanelViewerMode,
} from "../contextPanelViewState";
import { FileTypeIcon } from "./FileTypeIcon";
import { useRevealInFinderMenu } from "./RevealInFinderMenu";

type TabId = "files" | "diff" | "terminal" | "context";

export type PanelTab = TabId;

const TABS: { id: TabId; label: string; icon: ComponentType<IconProps> }[] = [
  { id: "files", label: "文件", icon: FolderIcon },
  { id: "diff", label: "Diff", icon: DiffIcon },
  { id: "terminal", label: "终端", icon: TerminalIcon },
  { id: "context", label: "上下文", icon: LayersIcon },
];

/** 将页签加入已打开列表，保持 TABS 中的固定顺序 */
function withOpenedTab(prev: TabId[], id: TabId): TabId[] {
  if (prev.includes(id)) return prev;
  return TABS.filter((t) => prev.includes(t.id) || t.id === id).map((t) => t.id);
}

interface FileRowProps {
  name: string;
  path: string;
  dir?: boolean;
  tag?: string;
  active?: boolean;
  onOpen: (path: string) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onMore?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}

function FileRow({ name, path, dir, tag, active, onOpen, onContextMenu, onMore }: FileRowProps) {
  const tr = useT();
  const row = (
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
  if (!onMore) return row;
  return (
    <div className="file-row-wrap">
      {row}
      <button
        type="button"
        className="file-row-more"
        aria-label={tr("文件操作")}
        title={tr("文件操作")}
        onClick={onMore}
      >
        <MoreIcon size={14} />
      </button>
    </div>
  );
}

interface ContextPanelContext {
  sessionFile?: string | null;
  tokens?: number | null;
  contextWindow?: number | null;
  usage?: UsageTotals | null;
  modelLabel?: string;
  title?: string;
  sessionId?: string;
  refreshKey?: number;
  /** 正在查看历史分支：上下文结构按该分支估算，不使用活动分支的精确占用 */
  viewingHistory?: boolean;
  branchName?: string;
  /** 会话是否正在运行 / 压缩中（用于禁用压缩操作） */
  running?: boolean;
  compacting?: boolean;
  onCompact?: (instructions?: string) => void | Promise<void>;
  onJumpToEntry?: (entryId: string) => void;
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
  /** 当前显示分支的条目：「上下文」页签用于估算占用结构 */
  contextEntries?: RawEntry[];
  /** 「上下文」页签所需的会话数据 */
  context?: ContextPanelContext | null;
  /** 外部请求切换右侧面板页签（如点击上下文弹层里的「上下文结构」） */
  tabRequest?: { tab: PanelTab; tick: number } | null;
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

export function ContextPanel({ open, cwd, sessionKey = null, sessionAliases, openRequest = null, contextEntries = [], context = null, tabRequest = null, onClose, onQuote, terminalFontSize = TERMINAL_FONT_SIZE_DEFAULT }: ContextPanelProps) {
  const tr = useT();
  const { openRevealMenu, openRevealMenuAt, menuElement: revealMenu } = useRevealInFinderMenu();
  const [width, setWidth] = useState<number>(readPanelWidth);
  /** 已打开的页签（按固定顺序）；首次打开面板默认只打开「文件」，其余通过菜单按需打开 */
  const [openedTabs, setOpenedTabs] = useState<TabId[]>(["files"]);
  const [tab, setTab] = useState<TabId | null>("files");
  /** 面板菜单的定位信息；非 null 表示菜单展开 */
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const prevOpenRef = useRef(open);
  // 面板每次从关闭到打开时，若没有任何已打开的页签，默认打开「文件」
  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (open && !wasOpen && openedTabs.length === 0) {
      setOpenedTabs(["files"]);
      setTab("files");
    }
  }, [open, openedTabs.length]);
  // 外部请求切换页签（例如从上下文弹层点击「上下文结构」）
  useEffect(() => {
    if (!tabRequest) return;
    setOpenedTabs((prev) => withOpenedTab(prev, tabRequest.tab));
    setTab(tabRequest.tab);
  }, [tabRequest]);
  // 菜单展开时按 Esc 关闭
  useEffect(() => {
    if (!menuPos) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenuPos(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuPos]);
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
  const [diffPath, setDiffPath] = useState<string | null>(null);
  /** 手动刷新进行中（用于旋转图标与禁用按钮） */
  const [refreshing, setRefreshing] = useState(false);
  /** 已打开文件查看器的重新加载计数 */
  const [viewerReloadTick, setViewerReloadTick] = useState(0);
  const changedFiles = status && status.files && typeof status.files === "object" ? Object.entries(status.files) : [];
  /** 打开的文件标签页（按打开顺序），可同时打开多个文件 */
  const [fileTabs, setFileTabs] = useState<PanelFileTab[]>([]);
  /** 当前激活的标签页 id；null 表示正在查看文件列表 */
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const tabScrollRef = useRef<HTMLDivElement>(null);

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
  }

  /** 打开文件：已打开则激活对应标签页并更新定位/模式，否则在末尾追加新标签页 */
  function openFile(
    path: string,
    viewerCwd: string | null,
    locate: PanelLocate | null,
    mode: PanelViewerMode | null = null,
  ) {
    const base = normalizeViewerCwd(viewerCwd, cwd);
    setFileTabs((prev) => openFileTab(prev, { path, viewerCwd: base, locate, mode }).tabs);
    setActiveKey(fileTabId(path, base));
    setOpenedTabs((prev) => withOpenedTab(prev, "files"));
    setTab("files");
  }

  /** 打开（或激活）一个面板页签 */
  function openTab(id: TabId) {
    setOpenedTabs((prev) => withOpenedTab(prev, id));
    setTab(id);
  }

  /** 关闭一个面板页签；若关闭的是当前页签，优先激活右侧相邻页签，其次左侧 */
  function closePanelTab(id: TabId) {
    const idx = openedTabs.indexOf(id);
    const next = openedTabs.filter((x) => x !== id);
    setOpenedTabs(next);
    if (tab === id) {
      const fallback = next[idx] ?? next[idx - 1] ?? null;
      setTab(fallback);
    }
  }

  function toggleMenu() {
    if (menuPos) {
      setMenuPos(null);
      return;
    }
    const rect = menuBtnRef.current?.getBoundingClientRect();
    if (!rect) return;
    setMenuPos({ top: rect.bottom + 4, right: Math.max(8, window.innerWidth - rect.right) });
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

  /** 手动刷新文件列表、git 状态并重新加载已打开的文件查看器 */
  async function refreshPanel() {
    if (!cwd || refreshing) return;
    setRefreshing(true);
    const startedAt = Date.now();
    try {
      const results = await Promise.allSettled([fsList(cwd, dir), gitStatus(cwd)]);
      const listResult = results[0];
      const statusResult = results[1];
      if (listResult.status === "fulfilled") {
        setEntries(listResult.value);
        setFsError(null);
      } else {
        setEntries([]);
        setFsError(String(listResult.reason));
      }
      const nextStatus = statusResult.status === "fulfilled" ? statusResult.value : null;
      setStatus(nextStatus);
      const nextFiles = nextStatus && nextStatus.files && typeof nextStatus.files === "object" ? Object.keys(nextStatus.files) : [];
      // 原 diff 目标已不在变更列表中时清除高亮
      const nextDiffPath = diffPath && nextFiles.includes(diffPath) ? diffPath : null;
      if (nextDiffPath !== diffPath) setDiffPath(nextDiffPath);
      setViewerReloadTick((v) => v + 1);
      // 本地请求过快时至少保留可见的旋转反馈，避免点击后"只闪一下"
      const elapsed = Date.now() - startedAt;
      if (elapsed < 400) await new Promise((resolve) => setTimeout(resolve, 400 - elapsed));
    } finally {
      setRefreshing(false);
    }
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
        <div className="tabs" role="tablist" aria-label={tr("右侧面板")}>
          {openedTabs.map((id) => {
            const t = TABS.find((x) => x.id === id);
            if (!t) return null;
            const TabIcon = t.icon;
            const active = tab === t.id;
            const label = tr(t.label);
            return (
              <div key={t.id} className={`panel-tab ${active ? "active" : ""}`}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`tab ${active ? "active" : ""}`}
                  onClick={() => setTab(t.id)}
                >
                  <TabIcon size={14} />
                  {label}
                  {t.id === "diff" && changedFiles.length > 0 && (
                    <span className="tab-count">{changedFiles.length}</span>
                  )}
                </button>
                <button
                  type="button"
                  className="tab-close"
                  aria-label={tr("关闭 {name}", { name: label })}
                  title={tr("关闭 {name}", { name: label })}
                  onClick={() => closePanelTab(t.id)}
                >
                  <CloseIcon size={10} />
                </button>
              </div>
            );
          })}
        </div>
        <button
          ref={menuBtnRef}
          type="button"
          className={`icon-btn sm panel-menu-btn panel-add-btn ${menuPos ? "on" : ""}`}
          aria-label={tr("面板菜单")}
          title={tr("面板菜单")}
          aria-haspopup="menu"
          aria-expanded={Boolean(menuPos)}
          onClick={toggleMenu}
        >
          <PlusIcon size={14} />
        </button>
        <div className="panel-head-spacer" />
        {(tab === "files" || tab === "diff") && (
          <button
            type="button"
            className="icon-btn sm panel-menu-btn panel-refresh-btn"
            aria-label={tr("刷新")}
            title={tr("刷新")}
            disabled={!cwd || refreshing}
            onClick={() => void refreshPanel()}
          >
            <RefreshIcon size={14} className={refreshing ? "ctx-spin" : undefined} />
          </button>
        )}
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
        {openedTabs.length === 0 && (
          <div className="pane active">
            <div className="empty">{tr("没有打开的面板，点击左上角 + 打开")}</div>
          </div>
        )}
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
                    reloadTick={viewerReloadTick}
                    initialMode={activeTab.mode ?? null}
                    modeRequest={
                      activeTab.modeTick != null
                        ? { mode: activeTab.mode ?? null, tick: activeTab.modeTick }
                        : null
                    }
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
                          onMore={(ev) => {
                            const r = ev.currentTarget.getBoundingClientRect();
                            openRevealMenuAt(Math.max(8, r.right - 176), r.bottom + 4, cwd, dir ? `${dir}/${e.name}` : e.name);
                          }}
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
                    <div key={p} className="change-row-wrap">
                      <button
                        type="button"
                        className={`change-row ${diffPath === p ? "active" : ""}`}
                        onContextMenu={(ev) => openRevealMenu(ev, cwd, p)}
                        onClick={() => {
                          setDiffPath(p);
                          // 点击变更文件时以 diff 模式在「文件」页签打开（或激活）标签页
                          openFile(p, null, null, "diff");
                        }}
                      >
                        <span className="change-code">{code}</span>
                        <span className="file-icon"><FileTypeIcon path={p} size={14} /></span>
                        <span className="change-path">{p}</span>
                      </button>
                      <button
                        type="button"
                        className="file-row-more"
                        aria-label={tr("文件操作")}
                        title={tr("文件操作")}
                        onClick={(ev) => {
                          const r = ev.currentTarget.getBoundingClientRect();
                          openRevealMenuAt(Math.max(8, r.right - 176), r.bottom + 4, cwd, p);
                        }}
                      >
                        <MoreIcon size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {terminalSeen && (
          <Suspense fallback={<div className="empty">{tr("加载中…")}</div>}>
            <TerminalPanel
              cwd={cwd}
              active={tab === "terminal"}
              onQuote={onQuote}
              fontSize={terminalFontSize}
            />
          </Suspense>
        )}

        {tab === "context" && (
          <div className="pane active">
            <ContextStructurePane
              cwd={cwd}
              sessionFile={context?.sessionFile ?? null}
              entries={contextEntries}
              tokens={context?.tokens ?? null}
              contextWindow={context?.contextWindow ?? null}
              usage={context?.usage ?? null}
              modelLabel={context?.modelLabel ?? ""}
              title={context?.title ?? ""}
              sessionId={context?.sessionId ?? ""}
              refreshKey={context?.refreshKey ?? 0}
              viewingHistory={context?.viewingHistory ?? false}
              branchName={context?.branchName ?? ""}
              running={context?.running ?? false}
              compacting={context?.compacting ?? false}
              onCompact={context?.onCompact}
              onJumpToEntry={context?.onJumpToEntry}
            />
          </div>
        )}

      </div>
      {menuPos && (
        <div className="menu-backdrop">
          <button
            type="button"
            className="menu-backdrop-hit"
            aria-label={tr("关闭菜单")}
            onMouseDown={() => setMenuPos(null)}
          />
          <div
            className="ctx-menu panel-menu"
            role="menu"
            aria-label={tr("面板菜单")}
            style={{ top: menuPos.top, right: menuPos.right }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {TABS.map((t) => {
              const TabIcon = t.icon;
              const isOpen = openedTabs.includes(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`ctx-menu-item panel-menu-item ${isOpen ? "on" : ""}`}
                  role="menuitemcheckbox"
                  aria-checked={isOpen}
                  onClick={() => {
                    if (isOpen) closePanelTab(t.id);
                    else openTab(t.id);
                    setMenuPos(null);
                  }}
                >
                  <TabIcon size={14} />
                  <span>{tr(t.label)}</span>
                  {t.id === "diff" && changedFiles.length > 0 && (
                    <span className="ctx-menu-count">{changedFiles.length}</span>
                  )}
                  {isOpen ? (
                    <CheckIcon size={14} className="panel-menu-check" />
                  ) : (
                    <PlusIcon size={14} className="panel-menu-plus" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {revealMenu}
    </aside>
  );
}
