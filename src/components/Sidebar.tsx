/* biome-ignore-all lint/a11y/useSemanticElements: 会话行与分组沿用 div 布局及既有样式（同下方 eslint-disable 约定） */
/* biome-ignore-all lint/a11y/noStaticElementInteractions: 会话行右键/拖放沿用 div 布局（同下方 eslint-disable 约定） */
/* eslint-disable jsx-a11y/prefer-tag-over-role, jsx-a11y/no-static-element-interactions -- 会话行/分组保留 div 以沿用既有布局样式 */
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { SessionSummary } from "../types";
import { searchSessions, type SessionSearchResult } from "../api";
import {
  ArchiveIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  FolderIcon,
  FolderInputIcon,
  FolderMinusIcon,
  FolderOpenIcon,
  FolderTreeIcon,
  ListIcon,
  MoreIcon,
  NewChatIcon,
  PanelLeftIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  RestoreIcon,
  SearchIcon,
  TrashIcon,
  WandSparklesIcon,
} from "./Icons";
import { useLang, useT } from "../i18n";
import { SideLoading } from "./SideLoading";
import { AccountFooter } from "./AccountFooter";
import { groupMergedSessions, sessionRelativeTime, sortMergedSessions } from "../sessionView";
import { isDraftId } from "../appHelpers";

interface SidebarProps {
  sessions: SessionSummary[];
  /** 侧边栏会话视图：按项目分组或按日期分组（在设置与搜索旁按钮切换） */
  sessionView: SessionListView;
  /** 切换会话视图（持久化由 App 的界面偏好层负责） */
  onSetSessionView: (view: SessionListView) => void;
  /** 草稿落盘后旧草稿 id -> 真实会话 id，用于让真实会话继承草稿原位置 */
  sessionIdAliases?: ReadonlyMap<string, string>;
  /** 每次对话发送时更新（seq 递增），触发当前会话移到未归档列表最前 */
  bumpSession?: { id: string; seq: number } | null;
  activeId: string | null;
  /** 会话浏览历史：是否可后退/前进 */
  canGoBack?: boolean;
  canGoForward?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
  onSelect: (session: SessionSummary) => void;
  onNew: () => void;
  onNewIn: (cwd: string) => void;
  onToggleArchive: (session: SessionSummary) => void;
  /** 批量归档多个会话（归档后可撤销） */
  onArchiveSessions: (sessions: SessionSummary[]) => void;
  onDeleteSessions: (sessions: SessionSummary[]) => void;
  onRenameSession: (session: SessionSummary) => void;
  onRegenerateTitle: (session: SessionSummary) => void;
  onExportSession: (session: SessionSummary) => void;
  onExportMarkdown: (session: SessionSummary) => void;
  onExportJson: (session: SessionSummary) => void;
  onCloneSession: (session: SessionSummary) => void;
  /** 打开「移动到项目」对话框（可传单个会话、批量选中会话或项目全部会话） */
  onMoveSessions?: (sessions: SessionSummary[]) => void;
  /** 移动完成后通知侧边栏展开并取消「移除项目」状态的目标目录 */
  revealProject?: { cwd: string; seq: number } | null;
  onCollapse?: () => void;
  onOpenSettings?: (tab?: "general" | "remote") => void;
  /** 首次会话快照尚未返回时为 true，避免初次加载闪「暂无会话」 */
  sessionsLoading?: boolean;
  /** 默认新会话目录：即使尚无会话也作为项目出现在侧边栏顶部，方便直接选择/新建 */
  defaultProjectCwd?: string;
  /** 后台运行完成、尚未打开的会话文件（侧栏绿点提示） */
  doneFiles?: Set<string>;
  /** 点击全文搜索结果：打开会话并跳到对应条目 */
  onJumpToMatch?: (file: string, entryId: string | null) => void;
}

function HighlightText({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const lower = text.toLowerCase();
  const parts: React.ReactNode[] = [];
  let pos = 0;
  let idx = lower.indexOf(query, pos);
  let n = 0;
  while (idx !== -1) {
    if (idx > pos) parts.push(text.slice(pos, idx));
    parts.push(<mark key={n++}>{text.slice(idx, idx + query.length)}</mark>);
    pos = idx + query.length;
    idx = lower.indexOf(query, pos);
  }
  if (pos < text.length) parts.push(text.slice(pos));
  return <>{parts}</>;
}

function roleLabel(role: string, tr: (zh: string) => string): string {
  switch (role) {
    case "user":
      return tr("你");
    case "assistant":
      return tr("助手");
    case "toolResult":
      return tr("工具");
    case "bashExecution":
      return "bash";
    case "compaction":
    case "branch_summary":
      return tr("摘要");
    case "custom_message":
      return tr("扩展");
    default:
      return role;
  }
}

import {
  STATION_KEYS,
  loadPinnedProjects,
  savePinnedProjects,
  sortProjectKeys,
  type SessionListView,
} from "../stationPrefs";

const COLLAPSE_KEY = STATION_KEYS.collapsedProjects;
const ORDER_KEY = STATION_KEYS.projectOrder;
const REMOVED_KEY = STATION_KEYS.removedProjects;
const SESSION_PAGE_SIZE = 20;

function loadProjectOrder(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(ORDER_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function loadCollapsed(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(COLLAPSE_KEY) ?? "{}") || {};
  } catch {
    return {};
  }
}

function loadRemovedProjects(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(REMOVED_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function projectOf(cwd: string | null): string {
  if (!cwd) return "未知项目";
  const parts = cwd.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? cwd;
}

function fmtTokenShort(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function Sidebar({
  sessions,
  sessionView,
  onSetSessionView,
  sessionIdAliases,
  bumpSession,
  activeId,
  canGoBack,
  canGoForward,
  onGoBack,
  onGoForward,
  onSelect,
  onNew,
  onNewIn,
  onToggleArchive,
  onArchiveSessions,
  onDeleteSessions,
  onRenameSession,
  onRegenerateTitle,
  onExportSession,
  onExportMarkdown,
  onExportJson,
  onCloneSession,
  onMoveSessions,
  revealProject,
  onCollapse,
  onOpenSettings,
  sessionsLoading = false,
  defaultProjectCwd,
  doneFiles,
  onJumpToMatch,
}: SidebarProps) {
  const tr = useT();
  const lang = useLang();
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(loadCollapsed);
  const [sessionLimits, setSessionLimits] = useState<Record<string, number>>({});
  const [showArchived, setShowArchived] = useState(false);
  /** 被从侧边栏移除的项目（cwd 或 file，持久化在本地；不删除会话） */
  const [removedProjects, setRemovedProjects] = useState<string[]>(loadRemovedProjects);
  const [showRemoved, setShowRemoved] = useState(false);
  /** 归档区按项目筛选（点击项目菜单「查看已归档」时设置） */
  const [archivedProjectFilter, setArchivedProjectFilter] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  /** 处于批量管理状态的项目（cwd 或 file），与归档区批量管理互斥 */
  const [bulkProject, setBulkProject] = useState<string | null>(null);
  const [bulkSelectedIds, setBulkSelectedIds] = useState<Set<string>>(() => new Set());
  const [pendingDelete, setPendingDelete] = useState<SessionSummary[] | null>(null);
  const [projectOrder, setProjectOrder] = useState<string[]>(loadProjectOrder);
  /** 置顶项目：始终排在项目列表最前 */
  const [pinnedProjects, setPinnedProjects] = useState<string[]>(loadPinnedProjects);
  const [mergedLimit, setMergedLimit] = useState(SESSION_PAGE_SIZE);
  // 合并视图的相对时间（"刚刚 / N 分钟前"）需要定时重渲染才会更新
  const [, bumpMinute] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    if (sessionView !== "merged") return;
    const timer = window.setInterval(bumpMinute, 60_000);
    return () => window.clearInterval(timer);
  }, [sessionView]);
  const [dragCwd, setDragCwd] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ s: SessionSummary; x: number; y: number } | null>(null);
  const [projectMenu, setProjectMenu] = useState<{ cwd: string; x: number; y: number } | null>(null);
  const dragCwdRef = useRef<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [dropTarget, setDropTarget] = useState<{ cwd: string; pos: "before" | "after" } | null>(null);

  useEffect(() => {
    try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify(collapsed)); } catch { /* 本地存储不可用时忽略 */ }
  }, [collapsed]);

  useEffect(() => {
    try { localStorage.setItem(REMOVED_KEY, JSON.stringify(removedProjects)); } catch { /* 本地存储不可用时忽略 */ }
  }, [removedProjects]);

  useEffect(() => {
    savePinnedProjects(pinnedProjects);
  }, [pinnedProjects]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        // 文件查看器内查找等已接管的 ⌘F 不再打开会话搜索
        if (e.defaultPrevented) return;
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    if (archivedSessionsEmpty() && !query.trim()) setShowArchived(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, query]);

  // 归档列表变化时退出空批量模式，并清理已不存在的选中项
  useEffect(() => {
    const archived = sessions.filter((s) => s.archived);
    if (archived.length === 0) {
      setSelectMode(false);
      setSelectedIds(new Set());
      return;
    }
    const ids = new Set(archived.map((s) => s.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [sessions]);

  // 当前筛选项目的已归档会话已不存在（被恢复/删除）时，退出项目筛选
  useEffect(() => {
    if (!archivedProjectFilter) return;
    const has = sessions.some((s) => s.archived && (s.cwd ?? s.file) === archivedProjectFilter);
    if (!has) setArchivedProjectFilter(null);
  }, [sessions, archivedProjectFilter]);

  // 切换归档筛选时退出归档批量管理，避免跨项目误选
  useEffect(() => {
    setSelectMode(false);
    setSelectedIds(new Set());
  }, [archivedProjectFilter]);

  // 外部请求展开并显示某个项目（例如会话刚移动进该项目）
  useEffect(() => {
    if (!revealProject?.cwd) return;
    const cwd = revealProject.cwd;
    setCollapsed((prev) => (prev[cwd] ? { ...prev, [cwd]: false } : prev));
    setRemovedProjects((prev) => (prev.includes(cwd) ? prev.filter((x) => x !== cwd) : prev));
    setSessionLimits((prev) => ({ ...prev, [cwd]: Math.max(prev[cwd] ?? SESSION_PAGE_SIZE, SESSION_PAGE_SIZE) }));
  }, [revealProject]);

  // 切到合并视图时退出仅适用于项目分组的交互状态
  useEffect(() => {
    if (sessionView !== "merged") return;
    setBulkProject(null);
    setBulkSelectedIds(new Set());
    setProjectMenu(null);
  }, [sessionView]);

  // 项目会话变化时清理选中项；该项目已无未归档会话则退出批量模式
  useEffect(() => {
    if (!bulkProject) return;
    const ids = new Set(
      sessions
        .filter((s) => !s.archived && (s.cwd ?? s.file) === bulkProject)
        .map((s) => s.id),
    );
    if (ids.size === 0) {
      setBulkProject(null);
      setBulkSelectedIds(new Set());
      return;
    }
    setBulkSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [sessions, bulkProject]);

  const kw = query.trim().toLowerCase();
  // 平时保持未归档会话的相对顺序稳定，避免后台 mtime 刷新或文件写入抖动导致列表上下跳动。
  // 每次用户对话发送（bumpSession.seq 变化）时把当前会话移到最前；草稿落盘换成真实 id 时继承原位置。
  const sessionOrderRef = useRef<string[]>([]);
  const lastBumpSeqRef = useRef<number>(0);
  const activeSessions = useMemo(() => {
    const actives = sessions.filter((s) => !s.archived);
    const prev = sessionOrderRef.current;
    const prevSet = new Set(prev);
    const byId = new Map(actives.map((s) => [s.id, s]));
    const successorOf = new Map<string, string>();
    if (sessionIdAliases) {
      for (const [oldId, newId] of sessionIdAliases) {
        if (prevSet.has(oldId) && byId.has(newId)) successorOf.set(oldId, newId);
      }
    }
    const usedIds = new Set<string>();
    const kept: SessionSummary[] = [];
    for (const id of prev) {
      const direct = byId.get(id);
      if (direct) {
        if (!usedIds.has(direct.id)) {
          kept.push(direct);
          usedIds.add(direct.id);
        }
        continue;
      }
      const successorId = successorOf.get(id);
      if (successorId && !usedIds.has(successorId)) {
        const successor = byId.get(successorId)!;
        kept.push(successor);
        usedIds.add(successor.id);
      }
    }
    const fresh = actives.filter((s) => !usedIds.has(s.id) && !prevSet.has(s.id));
    const next = [...fresh, ...kept];
    if (bumpSession && bumpSession.seq !== lastBumpSeqRef.current) {
      lastBumpSeqRef.current = bumpSession.seq;
      // 草稿 bump 后可能已落盘换 id，沿别名链解析到当前列表中存在的 id
      let targetId: string | undefined = bumpSession.id;
      const seenAliases = new Set<string>();
      while (targetId && !byId.has(targetId) && !seenAliases.has(targetId)) {
        seenAliases.add(targetId);
        targetId = sessionIdAliases?.get(targetId);
      }
      if (targetId && byId.has(targetId)) {
        const idx = next.findIndex((s) => s.id === targetId);
        if (idx > 0) next.unshift(...next.splice(idx, 1));
      }
    }
    sessionOrderRef.current = next.map((s) => s.id);
    return next;
  }, [sessions, sessionIdAliases, bumpSession]);
  const archivedSessions = sessions.filter((s) => s.archived);
  const shownArchived = archivedProjectFilter
    ? archivedSessions.filter((s) => (s.cwd ?? s.file) === archivedProjectFilter)
    : archivedSessions;

  const matches = (s: SessionSummary) =>
    !kw || s.name.toLowerCase().includes(kw) || (s.cwd ?? "").toLowerCase().includes(kw);

  // 按项目分组（未归档）；默认目录即使没有会话也显示为一个可选项目；已移除的项目不显示
  const removedSet = new Set(removedProjects);
  const pinnedSet = new Set(pinnedProjects);
  const groups = new Map<string, SessionSummary[]>();
  if (defaultProjectCwd && !kw && !removedSet.has(defaultProjectCwd)) groups.set(defaultProjectCwd, []);
  for (const s of activeSessions) {
    if (!matches(s)) continue;
    const key = s.cwd ?? s.file;
    if (removedSet.has(key)) continue;
    const list = groups.get(key);
    if (list) list.push(s);
    else groups.set(key, [s]);
  }

  function archivedSessionsEmpty() {
    return sessions.filter((s) => s.archived).length === 0;
  }

  // 自定义排序：置顶项目优先，组内按 order 顺序排列，未排过的按最近会话活跃顺序排在后面
  const orderedEntries: [string, SessionSummary[]][] = (() => {
    const entries = [...groups.entries()];
    if (projectOrder.length === 0 && pinnedProjects.length === 0) return entries;
    const byKey = new Map(entries);
    return sortProjectKeys(
      entries.map(([key]) => key),
      projectOrder,
      pinnedProjects,
    ).map((key) => [key, byKey.get(key)!] as [string, SessionSummary[]]);
  })();

  function orderedProjectKeysFor(key?: string): string[] {
    // 基于未过滤的全部分组顺序重排，避免筛选时拖动/移动弄乱隐藏项
    const allKeys: string[] = [];
    for (const s of activeSessions) {
      const k = s.cwd ?? s.file;
      if (!removedSet.has(k) && !allKeys.includes(k)) allKeys.push(k);
    }
    if (defaultProjectCwd && !removedSet.has(defaultProjectCwd) && !allKeys.includes(defaultProjectCwd)) {
      allKeys.push(defaultProjectCwd);
    }
    if (key && !allKeys.includes(key)) allKeys.push(key);
    return sortProjectKeys(allKeys, projectOrder, pinnedProjects);
  }

  function persistProjectOrder(orderedKeys: string[]) {
    setProjectOrder(orderedKeys);
    try { localStorage.setItem(ORDER_KEY, JSON.stringify(orderedKeys)); } catch { /* 本地存储不可用时忽略 */ }
  }

  /** 移动菜单：上移/下移一个项目；不跨置顶组边界（置顶切换单独通过「置顶项目」完成） */
  function canMoveProject(key: string, delta: -1 | 1): boolean {
    const keys = orderedProjectKeysFor(key);
    const from = keys.indexOf(key);
    const to = from + delta;
    if (from === -1 || to < 0 || to >= keys.length) return false;
    return pinnedSet.has(key) === pinnedSet.has(keys[to]);
  }

  function moveProject(key: string, delta: -1 | 1) {
    if (!canMoveProject(key, delta)) return;
    const keys = orderedProjectKeysFor(key);
    const from = keys.indexOf(key);
    const to = from + delta;
    [keys[from], keys[to]] = [keys[to]!, keys[from]!];
    persistProjectOrder(keys);
  }

  function onDropProject(targetCwd: string, pos: "before" | "after") {
    const source = dragCwdRef.current ?? dragCwd;
    dragCwdRef.current = null;
    setDropTarget(null);
    setDragCwd(null);
    if (!source || source === targetCwd) return;
    const orderedKeys = orderedProjectKeysFor(source);
    const from = orderedKeys.indexOf(source);
    if (from === -1) return;
    orderedKeys.splice(from, 1);
    let to = orderedKeys.indexOf(targetCwd);
    if (to === -1) to = orderedKeys.length;
    if (pos === "after") to += 1;
    orderedKeys.splice(to, 0, source);
    persistProjectOrder(orderedKeys);
  }

  const [searchResults, setSearchResults] = useState<SessionSearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  // 消息内容全文搜索（防抖），与标题筛选并行展示
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      searchSessions(q)
        .then((list) => {
          if (alive) setSearchResults(list);
        })
        .catch(() => {
          if (alive) setSearchResults([]);
        })
        .finally(() => {
          if (alive) setSearching(false);
        });
    }, 300);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const filteredArchived = shownArchived.filter(matches);
  // 合并视图：不区分项目（忽略项目移除与置顶），按时间排序，进行中的会话置顶
  const mergedSessions = sortMergedSessions(activeSessions.filter(matches));
  const visibleArchivedIds = filteredArchived.map((s) => s.id);
  const allVisibleSelected =
    visibleArchivedIds.length > 0 && visibleArchivedIds.every((id) => selectedIds.has(id));
  const selectedArchived = shownArchived.filter((s) => selectedIds.has(s.id));

  const bulkProjectSessions = bulkProject
    ? activeSessions.filter((s) => (s.cwd ?? s.file) === bulkProject && matches(s))
    : [];
  // 进行中的会话（运行中/等待输入）不允许归档
  const sessionInProgress = (s: SessionSummary) => Boolean(s.running || s.needsInput);
  const bulkSelectable = bulkProjectSessions.filter((s) => !sessionInProgress(s));
  const bulkSelected = bulkProjectSessions.filter((s) => bulkSelectedIds.has(s.id));
  const bulkArchivable = bulkSelected.filter((s) => !sessionInProgress(s));
  const allBulkSelected =
    bulkSelectable.length > 0 && bulkSelectable.every((s) => bulkSelectedIds.has(s.id));

  function enterBulkProject(cwd: string) {
    exitSelectMode();
    setBulkProject(cwd);
    setBulkSelectedIds(new Set());
    // 进入批量模式时展开项目，避免会话被折叠看不到
    setCollapsed((prev) => (prev[cwd] ? { ...prev, [cwd]: false } : prev));
  }

  function exitBulkProject() {
    setBulkProject(null);
    setBulkSelectedIds(new Set());
  }

  function toggleBulkProject(cwd: string) {
    if (bulkProject === cwd) exitBulkProject();
    else enterBulkProject(cwd);
  }

  function toggleBulkSelect(id: string) {
    const target = bulkProjectSessions.find((s) => s.id === id);
    if (target && sessionInProgress(target)) return;
    setBulkSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleBulkSelectAll() {
    setBulkSelectedIds((prev) => {
      const next = new Set(prev);
      if (allBulkSelected) {
        for (const s of bulkSelectable) next.delete(s.id);
      } else {
        for (const s of bulkSelectable) next.add(s.id);
      }
      return next;
    });
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAllVisible() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const id of visibleArchivedIds) next.delete(id);
      } else {
        for (const id of visibleArchivedIds) next.add(id);
      }
      return next;
    });
  }

  function exitSelectMode() {
    setSelectMode(false);
    setSelectedIds(new Set());
  }

  function toggleProject(key: string) {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  /** 置顶 / 取消置顶项目 */
  function togglePinProject(key: string) {
    setPinnedProjects((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }

  /** 折叠所有项目分组 */
  function collapseAllProjects() {
    setCollapsed(() => Object.fromEntries(orderedEntries.map(([key]) => [key, true])));
  }

  /** 展开所有项目分组 */
  function expandAllProjects() {
    setCollapsed({});
  }

  /** 从侧边栏移除项目（不删除会话），可在「已移除的项目」中恢复 */
  function removeProject(key: string) {
    setRemovedProjects((prev) => (prev.includes(key) ? prev : [...prev, key]));
    setCollapsed((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    if (bulkProject === key) exitBulkProject();
    if (archivedProjectFilter === key) setArchivedProjectFilter(null);
  }

  /** 恢复被移除的项目 */
  function restoreProject(key: string) {
    setRemovedProjects((prev) => prev.filter((k) => k !== key));
  }

  function openMenu(s: SessionSummary, x: number, y: number) {
    setProjectMenu(null);
    setMenu({ s, x, y });
  }

  // 关闭菜单；若焦点还停在会话行快捷按钮上，及时 blur，避免按钮保持显示
  function closeMenu() {
    const el = document.activeElement;
    if (el instanceof HTMLElement && el.closest(".session-actions")) el.blur();
    setMenu(null);
  }

  function closeProjectMenu() {
    setProjectMenu(null);
  }

  // 菜单打开时：Esc 或窗口失焦关闭（会话菜单与项目菜单共用）
  useEffect(() => {
    if (!menu && !projectMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMenu();
        setProjectMenu(null);
      }
    };
    const onBlur = () => {
      closeMenu();
      setProjectMenu(null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, [menu, projectMenu]);

  // 删除确认弹窗：Esc 关闭；项目批量模式 Esc 退出
  useEffect(() => {
    if (!pendingDelete && !bulkProject) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (pendingDelete) {
        e.preventDefault();
        setPendingDelete(null);
      } else if (bulkProject && !menu) {
        e.preventDefault();
        setBulkProject(null);
        setBulkSelectedIds(new Set());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingDelete, bulkProject, menu]);

  // 会话行第二行元信息：仅合并（按日期）视图显示相对时间 + 项目短名；
  // 按文件夹分组时项目已在分组标题里，不重复显示小字
  function metaLabel(s: SessionSummary): string | null {
    if (sessionView !== "merged") return null;
    const time = sessionRelativeTime(s.mtime, Date.now(), lang);
    return s.cwd ? `${time} · ${projectOf(s.cwd)}` : time;
  }

  function renderSessionRow(s: SessionSummary, inArchived: boolean) {
    const meta = metaLabel(s);
    const isActive = s.id === activeId;
    const inBulkProject = !inArchived && bulkProject === (s.cwd ?? s.file);
    const archiveBlocked = !inArchived && sessionInProgress(s);
    if ((inArchived && selectMode) || inBulkProject) {
      const checked = inArchived ? selectedIds.has(s.id) : bulkSelectedIds.has(s.id);
      const selectDisabled = !inArchived && sessionInProgress(s);
      return (
        <div
          key={s.id}
          className={`session-row selectable${checked ? " selected" : ""}`}
          role="group"
        >
          <button
            type="button"
            className="session session-check"
            role="checkbox"
            aria-checked={checked}
            disabled={selectDisabled}
            title={selectDisabled ? tr("会话正在进行中，无法归档") : (s.cwd ?? "")}
            onClick={() => (inArchived ? toggleSelect(s.id) : toggleBulkSelect(s.id))}
          >
            <span className={`checkbox${checked ? " checked" : ""}`}>
              {checked && <CheckIcon size={12} />}
            </span>
            <span className="session-main">
              <span className="session-name">{tr(s.name)}</span>
              {meta && <span className="session-meta">{meta}</span>}
            </span>
          </button>
        </div>
      );
    }
    let state = "idle";
    let stateTitle = s.cwd ?? "";
    if (!inArchived) {
      if (s.needsInput) {
        state = "waiting";
        stateTitle = tr("等待确认/输入");
      } else if (s.running) {
        state = "running";
        stateTitle = tr("运行中");
      } else if (doneFiles?.has(s.file)) {
        state = "done";
        stateTitle = tr("已完成");
      }
    }
    // 会话行仅对免费模型显示累计 tokens，不显示费用
    const usageTotals = s.usageTotals;
    const usageText = usageTotals && usageTotals.cost === 0 && usageTotals.totalTokens > 0
      ? `${fmtTokenShort(usageTotals.totalTokens)} tok`
      : "";
    const usageTitle = usageText && usageTotals
      ? tr("累计 {tokens} tokens", { tokens: usageTotals.totalTokens })
      : "";
    return (
      <div
        key={s.id}
        className={`session-row${inArchived ? " archived-row" : ""}`}
        role="group"
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu(s, e.clientX, e.clientY);
        }}
      >
        <button
          type="button"
          className={`session ${state} ${isActive ? "active" : ""}`}
          onClick={() => onSelect(s)}
          title={`${tr(s.name)}${stateTitle ? `\n${stateTitle}` : ""}`}
        >
          <span className="session-main">
            <span className="session-name">{tr(s.name)}</span>
            {meta && <span className="session-meta">{meta}</span>}
          </span>
          {usageText && (
            <span className="session-cost" title={usageTitle}>
              {usageText}
            </span>
          )}
          {state === "running" && <SideLoading />}
          {state === "done" && (
            <span className="session-done" aria-hidden="true">
              <CheckIcon size={13} />
            </span>
          )}
          <span className="mark" />
        </button>
        <div className="session-actions">
          <button
            type="button"
            className={`session-archive ${inArchived ? "unarchive" : ""}`}
            disabled={archiveBlocked}
            title={
              archiveBlocked
                ? tr("会话正在进行中，无法归档")
                : inArchived
                  ? tr("取消归档（恢复到我项目列表）")
                  : tr("归档会话（移入下方「已归档」，不删除会话文件）")
            }
            aria-label={inArchived ? tr("恢复 {name}", { name: s.name }) : tr("归档 {name}", { name: s.name })}
            onClick={(e) => {
              e.stopPropagation();
              onToggleArchive(s);
            }}
          >
            {inArchived ? <RestoreIcon /> : <ArchiveIcon />}
          </button>
          {inArchived && (
            <button
              type="button"
              className="session-delete"
              title={tr("删除会话（永久删除会话文件）")}
              aria-label={tr("删除 {name}", { name: s.name })}
              onClick={(e) => {
                e.stopPropagation();
                setPendingDelete([s]);
              }}
            >
              <TrashIcon />
            </button>
          )}
          <button
            type="button"
            className="session-more"
            title={tr("会话菜单（也可右键）")}
            aria-label={tr("会话菜单 {name}", { name: s.name })}
            onClick={(e) => {
              e.stopPropagation();
              if (menu?.s.id === s.id) {
                closeMenu();
                return;
              }
              const r = e.currentTarget.getBoundingClientRect();
              openMenu(s, r.right, r.bottom + 2);
            }}
          >
            <MoreIcon />
          </button>
        </div>
      </div>
    );
  }

  return (
    <aside className="sidebar" aria-label={tr("会话列表")}>
      <div className="sb-history" role="group" aria-label={tr("会话历史导航")}>
        <button
          type="button"
          className="icon-btn sb-history-btn"
          disabled={!canGoBack}
          onClick={onGoBack}
          aria-label={tr("后退")}
          title={tr("后退")}
        >
          <ChevronLeftIcon size={16} />
        </button>
        <button
          type="button"
          className="icon-btn sb-history-btn"
          disabled={!canGoForward}
          onClick={onGoForward}
          aria-label={tr("前进")}
          title={tr("前进")}
        >
          <ChevronRightIcon size={16} />
        </button>
      </div>
      <div className="sb-top-row">
        <button type="button" className="new-btn" onClick={onNew}>
          <span className="plus"><NewChatIcon /></span>
          {tr("新会话")}
        </button>
        <button
          type="button"
          className="icon-btn sb-view-toggle"
          aria-label={tr("切换会话视图")}
          aria-pressed={sessionView === "merged"}
          title={
            sessionView === "merged"
              ? tr("当前按日期分组，点击切换为按项目分组")
              : tr("当前按项目分组，点击切换为按日期分组")
          }
          onClick={() => onSetSessionView(sessionView === "merged" ? "project" : "merged")}
        >
          {sessionView === "merged" ? <CalendarIcon size={15} /> : <FolderTreeIcon size={15} />}
        </button>
        {!searchOpen && !query && (
          <button
            type="button"
            className="icon-btn search-toggle"
            aria-label={tr("筛选会话")}
            title={tr("筛选会话 (⌘F)")}
            onClick={() => setSearchOpen(true)}
          >
            <SearchIcon />
          </button>
        )}
        {onCollapse && (
          <button
            type="button"
            className="icon-btn sb-collapse-btn"
            aria-label={tr("收起侧边栏")}
            title={tr("收起侧边栏 (⌘B)")}
            onClick={onCollapse}
          >
            <PanelLeftIcon />
          </button>
        )}
      </div>
      {(searchOpen || query) && (
        <div className="sb-search">
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onBlur={() => {
              if (!query.trim()) setSearchOpen(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setQuery("");
                setSearchOpen(false);
              } else if (e.key === "Enter" && document.querySelector('.sidebar .session')) {
                const first = document.querySelector('.sidebar .session') as HTMLButtonElement | null;
                first?.click();
              }
            }}
            placeholder={tr("筛选会话…")}
            aria-label={tr("筛选会话")}
          />
          {query && (
            <button
              type="button"
              className="sb-search-clear"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setQuery("");
                setSearchOpen(false);
              }}
              aria-label={tr("清空筛选")}
            >
              <CloseIcon size={12} />
            </button>
          )}
        </div>
      )}

      <div className="list">
        {sessionView === "project" && orderedEntries.map(([cwd, list]) => {
          const project = projectOf(cwd);
          const isCollapsed = !kw && Boolean(collapsed[cwd]);
          const isPinned = pinnedSet.has(cwd);
          const bulkMode = bulkProject === cwd;
            let dropClass = "";
            if (dropTarget?.cwd === cwd) {
              dropClass = dropTarget.pos === "before" ? " drop-before" : " drop-after";
            }
          return (
            <div
              key={cwd}
              className={`project-group${dropClass}`}
              role="group"
              onDragOver={(e) => {
                if (!dragCwdRef.current) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                const rect = e.currentTarget.getBoundingClientRect();
                const pos = e.clientY < rect.top + Math.min(rect.height / 2, 24) ? "before" : "after";
                if (dropTarget?.cwd !== cwd || dropTarget.pos !== pos) setDropTarget({ cwd, pos });
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const pos = dropTarget?.cwd === cwd ? dropTarget.pos : "before";
                onDropProject(cwd, pos);
              }}
            >
              <div
                className={`repo ${isCollapsed ? "collapsed" : ""} ${dragCwd === cwd ? "dragging" : ""} ${isPinned ? "pinned" : ""}`}
                role="group"
                draggable
                title={`${cwd}${isCollapsed ? tr("（已收起，点击展开）") : tr("（点击收起，按住可拖动排序）")}`}
                onDragStart={(e) => {
                  dragCwdRef.current = cwd;
                  setDragCwd(cwd);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", cwd);
                }}
                onDragEnd={() => {
                  dragCwdRef.current = null;
                  setDragCwd(null);
                  setDropTarget(null);
                }}
              >
                <button
                  type="button"
                  className="repo-main"
                  onClick={() => toggleProject(cwd)}
                >
                  <span className="repo-caret">
                    {isCollapsed ? <ChevronRightIcon size={14} /> : <ChevronDownIcon size={14} />}
                  </span>
                  <span className={`repo-folder ${isCollapsed ? "collapsed" : ""}`}>
                    {isCollapsed ? <FolderIcon size={14} /> : <FolderOpenIcon size={14} />}
                  </span>
                  {isPinned && (
                    <span className="repo-pin" title={tr("已置顶")}>
                      <PinIcon size={12} />
                    </span>
                  )}
                  <span className="repo-name">{tr(project)}</span>
                  {list.length > 0 && <span className="repo-count">{list.length}</span>}
                </button>
                <button
                  type="button"
                  className="repo-add"
                  title={tr("在 {project} 新建会话", { project })}
                  aria-label={tr("在 {project} 新建会话", { project })}
                  onClick={(e) => {
                    e.stopPropagation();
                    onNewIn(cwd);
                  }}
                >
                  <NewChatIcon />
                </button>
                <button
                  type="button"
                  className={`repo-more${bulkMode ? " active" : ""}`}
                  title={tr("项目菜单")}
                  aria-label={tr("项目菜单")}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (projectMenu?.cwd === cwd) {
                      closeProjectMenu();
                      return;
                    }
                    const r = e.currentTarget.getBoundingClientRect();
                    closeMenu();
                    setProjectMenu({ cwd, x: r.right, y: r.bottom + 2 });
                  }}
                >
                  <MoreIcon size={13} />
                </button>
                {list.some((s) => s.running) ? (
                  <SideLoading />
                ) : (
                  list.some((s) => doneFiles?.has(s.file)) && (
                    <span className="repo-done" title={tr("已完成")}>
                      <CheckIcon size={13} />
                    </span>
                  )
                )}
              </div>
              {bulkMode && (
                <div className="sb-bulk-bar">
                  <button type="button" className="sb-bulk-all" disabled={bulkSelectable.length === 0} onClick={toggleBulkSelectAll}>
                    {allBulkSelected ? tr("取消全选") : tr("全选")}
                  </button>
                  <span className="sb-bulk-count">
                    {tr("已选 {n} 项", { n: bulkSelected.length })}
                  </span>
                  <button
                    type="button"
                    className="sb-bulk-archive"
                    disabled={bulkArchivable.length === 0}
                    title={bulkSelected.length > bulkArchivable.length ? tr("已选会话中包含进行中的会话，无法归档") : undefined}
                    onClick={() => {
                      const list = bulkArchivable;
                      if (list.length === 0) return;
                      exitBulkProject();
                      onArchiveSessions(list);
                    }}
                  >
                    <ArchiveIcon size={12} />
                    {tr("归档")}
                  </button>
                  {onMoveSessions && (
                    <button
                      type="button"
                      className="sb-bulk-move"
                      title={tr("移动所选会话到其他项目")}
                      aria-label={tr("移动所选会话到其他项目")}
                      disabled={bulkSelected.length === 0}
                      onClick={() => {
                        const list = bulkSelected;
                        if (list.length === 0) return;
                        exitBulkProject();
                        onMoveSessions(list);
                      }}
                    >
                      <FolderInputIcon size={12} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="sb-bulk-delete"
                    disabled={bulkSelected.length === 0}
                    onClick={() => setPendingDelete(bulkSelected)}
                  >
                    <TrashIcon size={12} />
                    {tr("删除")}
                  </button>
                  <button type="button" className="sb-bulk-done" onClick={exitBulkProject}>
                    {tr("完成")}
                  </button>
                </div>
              )}
                  {!isCollapsed && (() => {
                const limit = kw || bulkMode ? list.length : (sessionLimits[cwd] ?? SESSION_PAGE_SIZE);
                const visible = list.slice(0, limit);
                return (
                  <>
                    {visible.map((s) => renderSessionRow(s, false))}
                    {list.length === 0 && !kw && (
                      <div className="sb-project-empty">{tr("点击右侧 + 在此目录新建会话")}</div>
                    )}
                    {!kw && !bulkMode && list.length > SESSION_PAGE_SIZE && (
                      <div className="session-pager">
                        {list.length > limit && (
                          <button
                            type="button"
                            className="session-pager-btn"
                            onClick={() => setSessionLimits((prev) => ({ ...prev, [cwd]: limit + SESSION_PAGE_SIZE }))}
                          >
                            {tr("加载更多")}（{list.length - limit}）
                          </button>
                        )}
                        {limit > SESSION_PAGE_SIZE && (
                          <button
                            type="button"
                            className="session-pager-btn"
                            onClick={() => setSessionLimits((prev) => ({ ...prev, [cwd]: SESSION_PAGE_SIZE }))}
                          >
                            {tr("收起")}
                          </button>
                        )}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          );
        })}
        {sessionView === "merged" && (() => {
          const limit = kw ? mergedSessions.length : mergedLimit;
          const visible = mergedSessions.slice(0, limit);
          const dayGroups = groupMergedSessions(visible, Date.now(), lang);
          return (
            <>
              {dayGroups.map((group) => (
                <div key={group.key} className="project-group merged-group" role="group">
                  <div className="sb-date-label">{group.label}</div>
                  {group.sessions.map((s) => renderSessionRow(s, false))}
                </div>
              ))}
              {!kw && mergedSessions.length > SESSION_PAGE_SIZE && (
                <div className="session-pager">
                  {mergedSessions.length > limit && (
                    <button
                      type="button"
                      className="session-pager-btn"
                      onClick={() => setMergedLimit(limit + SESSION_PAGE_SIZE)}
                    >
                      {tr("加载更多")}（{mergedSessions.length - limit}）
                    </button>
                  )}
                  {limit > SESSION_PAGE_SIZE && (
                    <button
                      type="button"
                      className="session-pager-btn"
                      onClick={() => setMergedLimit(SESSION_PAGE_SIZE)}
                    >
                      {tr("收起")}
                    </button>
                  )}
                </div>
              )}
            </>
          );
        })()}
        {activeSessions.length === 0 && !kw && !sessionsLoading && <div className="repo">{tr("暂无会话")}</div>}
        {activeSessions.length === 0 && !kw && sessionsLoading && <div className="repo">{tr("加载中…")}</div>}
        {activeSessions.length > 0 &&
          !kw &&
          !sessionsLoading &&
          sessionView === "project" &&
          orderedEntries.length === 0 && (
            <div className="repo">{tr("所有项目已移除")}</div>
          )}
        {kw &&
          (sessionView === "merged" ? mergedSessions.length === 0 : groups.size === 0) &&
          filteredArchived.length === 0 && <div className="repo">{tr("没有匹配的会话")}</div>}
      </div>

      {kw && (searching || searchResults.length > 0) && (
        <div className="sb-search-results" role="region" aria-label={tr("消息内容匹配")}>
          <div className="sb-sr-head">
            <SearchIcon size={12} />
            <span>{tr("消息内容匹配")}</span>
            {searching && <span className="spinner" />}
          </div>
          <div className="sb-sr-list">
            {searchResults.map((r) => (
              <div key={r.file} className="sb-sr-group">
                <div className="sb-sr-session" title={r.cwd ?? ""}>
                  <span className="sb-sr-name">{tr(r.name)}</span>
                  {r.archived && <span className="sb-sr-tag">{tr("已归档")}</span>}
                </div>
                {r.matches.map((m, i) => (
                  <button
                    key={i}
                    type="button"
                    className="sb-sr-match"
                    title={m.snippet}
                    onClick={() => onJumpToMatch?.(r.file, m.entryId)}
                  >
                    <span className="sb-sr-role">{roleLabel(m.role, tr)}</span>
                    <span className="sb-sr-snippet">
                      <HighlightText text={m.snippet} query={kw} />
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {(archivedSessions.length > 0 || showArchived) && (
        <div className={`sb-archived${selectMode ? " selecting" : ""}`}>
          <div className="sb-archived-top">
            <button type="button" className="sb-archived-head" onClick={() => setShowArchived((v) => !v)} aria-expanded={showArchived}>
              <span className="sb-archived-icon"><ArchiveIcon size={14} /></span>
              <span>{tr("已归档")}</span>
              {archivedProjectFilter && (
                <span className="sb-archived-scope" title={archivedProjectFilter}>
                  {projectOf(archivedProjectFilter)}
                </span>
              )}
              <span className="sb-archived-count">{shownArchived.length}</span>
              <span className="sb-archived-caret">
                {showArchived ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
              </span>
            </button>
            {archivedProjectFilter && (
              <button
                type="button"
                className="sb-archived-clear"
                title={tr("查看全部归档")}
                aria-label={tr("查看全部归档")}
                onClick={() => setArchivedProjectFilter(null)}
              >
                <CloseIcon size={12} />
              </button>
            )}
            {archivedSessions.length > 0 && (
              <button
                type="button"
                className="sb-archived-manage"
                title={selectMode ? tr("退出批量管理") : tr("批量管理归档会话")}
                onClick={() => {
                  if (selectMode) exitSelectMode();
                  else {
                    exitBulkProject();
                    setShowArchived(true);
                    setSelectMode(true);
                  }
                }}
              >
                {selectMode ? tr("完成") : tr("管理")}
              </button>
            )}
          </div>
          {showArchived && selectMode && (
            <div className="sb-bulk-bar">
              <button type="button" className="sb-bulk-all" onClick={toggleSelectAllVisible}>
                {allVisibleSelected ? tr("取消全选") : tr("全选")}
              </button>
              <span className="sb-bulk-count">{tr("已选 {n} 项", { n: selectedArchived.length })}</span>
              <button
                type="button"
                className="sb-bulk-delete"
                disabled={selectedArchived.length === 0}
                onClick={() => setPendingDelete(selectedArchived)}
              >
                <TrashIcon size={12} />
                {tr("删除")}
              </button>
            </div>
          )}
          {showArchived && (
            <div className="sb-archived-list">
              {filteredArchived.map((s) => renderSessionRow(s, true))}
              {filteredArchived.length === 0 && <div className="sb-archived-empty">{tr("无匹配归档")}</div>}
            </div>
          )}
        </div>
      )}

      {removedProjects.length > 0 && (
        <div className="sb-archived sb-removed">
          <div className="sb-archived-top">
            <button
              type="button"
              className="sb-archived-head"
              onClick={() => setShowRemoved((v) => !v)}
              aria-expanded={showRemoved}
            >
              <span className="repo-caret">
                {showRemoved ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
              </span>
              <FolderMinusIcon size={14} />
              <span>{tr("已移除的项目")}</span>
              <span className="sb-archived-count">{removedProjects.length}</span>
            </button>
          </div>
          {showRemoved && (
            <div className="sb-archived-list">
              {removedProjects.map((key) => (
                <div key={key} className="sb-removed-item" title={key}>
                  <span className="sb-removed-name">{tr(projectOf(key))}</span>
                  <button
                    type="button"
                    className="sb-removed-restore"
                    title={tr("恢复 {name}", { name: projectOf(key) })}
                    aria-label={tr("恢复 {name}", { name: projectOf(key) })}
                    onClick={() => restoreProject(key)}
                  >
                    <RestoreIcon size={12} />
                    {tr("恢复")}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {projectMenu && (() => {
        const cwd = projectMenu.cwd;
        const projectSessions = activeSessions.filter((s) => (s.cwd ?? s.file) === cwd);
        const projectArchivable = projectSessions.filter((s) => !sessionInProgress(s));
        const projectArchivedCount = archivedSessions.filter((s) => (s.cwd ?? s.file) === cwd).length;
        return (
        <div className="menu-backdrop">
          <button
            type="button"
            className="menu-backdrop-hit"
            aria-label={tr("关闭菜单")}
            onMouseDown={() => closeProjectMenu()}
            onContextMenu={(e) => {
              e.preventDefault();
              closeProjectMenu();
            }}
          />
          <div
            className="ctx-menu"
            role="menu"
            style={{
              left: Math.max(8, Math.min(projectMenu.x - 160, window.innerWidth - 168)),
              top: Math.max(8, Math.min(projectMenu.y, Math.max(8, window.innerHeight - 470))),
            }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="ctx-menu-item"
              role="menuitem"
              onClick={() => {
                closeProjectMenu();
                togglePinProject(cwd);
              }}
            >
              {pinnedSet.has(cwd) ? <PinOffIcon size={14} /> : <PinIcon size={14} />}
              {pinnedSet.has(cwd) ? tr("取消置顶") : tr("置顶项目")}
            </button>
            <button
              type="button"
              className="ctx-menu-item"
              role="menuitem"
              disabled={!canMoveProject(cwd, -1)}
              onClick={() => {
                closeProjectMenu();
                moveProject(cwd, -1);
              }}
            >
              <ArrowUpIcon size={14} />
              {tr("上移")}
            </button>
            <button
              type="button"
              className="ctx-menu-item"
              role="menuitem"
              disabled={!canMoveProject(cwd, 1)}
              onClick={() => {
                closeProjectMenu();
                moveProject(cwd, 1);
              }}
            >
              <ArrowDownIcon size={14} />
              {tr("下移")}
            </button>
            <div className="ctx-menu-sep" />
            <button
              type="button"
              className="ctx-menu-item"
              role="menuitem"
              onClick={() => {
                closeProjectMenu();
                onNewIn(cwd);
              }}
            >
              <PlusIcon size={14} />
              {tr("新建会话")}
            </button>
            <button
              type="button"
              className="ctx-menu-item"
              role="menuitem"
              onClick={() => {
                closeProjectMenu();
                toggleBulkProject(cwd);
              }}
            >
              {bulkProject === cwd ? <CheckIcon size={14} /> : <ListIcon size={14} />}
              {bulkProject === cwd ? tr("退出批量管理") : tr("批量管理会话")}
            </button>
            <div className="ctx-menu-sep" />
            <button
              type="button"
              className="ctx-menu-item"
              role="menuitem"
              onClick={() => {
                closeProjectMenu();
                collapseAllProjects();
              }}
            >
              <ChevronsDownUpIcon size={14} />
              {tr("全部折叠")}
            </button>
            <button
              type="button"
              className="ctx-menu-item"
              role="menuitem"
              onClick={() => {
                closeProjectMenu();
                expandAllProjects();
              }}
            >
              <ChevronsUpDownIcon size={14} />
              {tr("全部展开")}
            </button>
            <div className="ctx-menu-sep" />
            <button
              type="button"
              className="ctx-menu-item"
              role="menuitem"
              disabled={projectArchivable.length === 0}
              title={projectSessions.length > projectArchivable.length ? tr("进行中的会话无法归档，已自动跳过") : undefined}
              onClick={() => {
                closeProjectMenu();
                onArchiveSessions(projectArchivable);
              }}
            >
              <ArchiveIcon size={14} />
              {tr("归档全部会话")}
              <span className="ctx-menu-count">{projectArchivable.length}</span>
            </button>
            {projectArchivedCount > 0 && (
              <button
                type="button"
                className="ctx-menu-item"
                role="menuitem"
                onClick={() => {
                  closeProjectMenu();
                  exitSelectMode();
                  setArchivedProjectFilter(cwd);
                  setShowArchived(true);
                }}
              >
                <RestoreIcon size={14} />
                {tr("查看已归档")}
                <span className="ctx-menu-count">{projectArchivedCount}</span>
              </button>
            )}
            <div className="ctx-menu-sep" />
            <button
              type="button"
              className="ctx-menu-item danger"
              role="menuitem"
              title={tr("从侧边栏移除该项目（不删除会话）")}
              onClick={() => {
                closeProjectMenu();
                removeProject(cwd);
              }}
            >
              <FolderMinusIcon size={14} />
              {tr("移除项目")}
            </button>
            {onMoveSessions && (
              <>
                <div className="ctx-menu-sep" />
                <button
                  type="button"
                  className="ctx-menu-item"
                  role="menuitem"
                  disabled={projectSessions.length === 0}
                  title={tr("将该项目全部未归档会话移动到另一个项目")}
                  onClick={() => {
                    const list = projectSessions;
                    closeProjectMenu();
                    exitBulkProject();
                    onMoveSessions(list);
                  }}
                >
                  <FolderInputIcon size={14} />
                  {tr("移动全部会话到项目…")}
                </button>
              </>
            )}
            <div className="ctx-menu-sep" />
            <button
              type="button"
              className="ctx-menu-item danger"
              role="menuitem"
              disabled={projectSessions.length === 0}
              onClick={() => {
                closeProjectMenu();
                setPendingDelete(projectSessions);
              }}
            >
              <TrashIcon size={14} />
              {tr("删除全部会话…")}
              <span className="ctx-menu-count">{projectSessions.length}</span>
            </button>
          </div>
        </div>
        );
      })()}

      {menu && (
        <div className="menu-backdrop">
          <button
            type="button"
            className="menu-backdrop-hit"
            aria-label={tr("关闭菜单")}
            onMouseDown={() => closeMenu()}
            onContextMenu={(e) => {
              e.preventDefault();
              closeMenu();
            }}
          />
          <div
            className="ctx-menu"
            role="menu"
            style={{
              left: Math.max(8, Math.min(menu.x, window.innerWidth - 176)),
              top: Math.max(8, Math.min(menu.y, window.innerHeight - 300)),
            }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="ctx-menu-item"
              role="menuitem"
              onClick={() => {
                const s = menu.s;
                closeMenu();
                onRenameSession(s);
              }}
            >
              <PencilIcon size={14} />
              {tr("重命名")}
            </button>
            <button
              type="button"
              className="ctx-menu-item"
              role="menuitem"
              onClick={() => {
                const s = menu.s;
                closeMenu();
                onRegenerateTitle(s);
              }}
            >
              <WandSparklesIcon size={14} />
              {tr("重新生成标题")}
            </button>
            <button
              type="button"
              className="ctx-menu-item"
              role="menuitem"
              onClick={() => {
                const s = menu.s;
                closeMenu();
                onExportSession(s);
              }}
            >
              <DownloadIcon size={14} />
              {tr("导出 HTML")}
            </button>
            <button
              type="button"
              className="ctx-menu-item"
              role="menuitem"
              onClick={() => {
                const s = menu.s;
                closeMenu();
                onExportMarkdown(s);
              }}
            >
              <DownloadIcon size={14} />
              {tr("导出 Markdown")}
            </button>
            <button
              type="button"
              className="ctx-menu-item"
              role="menuitem"
              onClick={() => {
                const s = menu.s;
                closeMenu();
                onExportJson(s);
              }}
            >
              <DownloadIcon size={14} />
              {tr("导出 JSON")}
            </button>
            <button
              type="button"
              className="ctx-menu-item"
              role="menuitem"
              onClick={() => {
                const s = menu.s;
                closeMenu();
                onCloneSession(s);
              }}
            >
              <CopyIcon size={14} />
              {tr("克隆为新会话")}
            </button>
            {onMoveSessions && !isDraftId(menu.s.id) && (
              <button
                type="button"
                className="ctx-menu-item"
                role="menuitem"
                disabled={menu.s.running}
                title={menu.s.running ? tr("会话正在运行，请稍后再移动") : undefined}
                onClick={() => {
                  const s = menu.s;
                  closeMenu();
                  onMoveSessions([s]);
                }}
              >
                <FolderInputIcon size={14} />
                {tr("移动到项目…")}
              </button>
            )}
            <div className="ctx-menu-sep" />
            <button
              type="button"
              className="ctx-menu-item"
              role="menuitem"
              disabled={!menu.s.archived && sessionInProgress(menu.s)}
              title={!menu.s.archived && sessionInProgress(menu.s) ? tr("会话正在进行中，无法归档") : undefined}
              onClick={() => {
                const s = menu.s;
                closeMenu();
                onToggleArchive(s);
              }}
            >
              {menu.s.archived ? <RestoreIcon size={14} /> : <ArchiveIcon size={14} />}
              {menu.s.archived ? tr("取消归档") : tr("归档会话")}
            </button>
            {menu.s.archived && (
              <>
                <div className="ctx-menu-sep" />
                <button
                  type="button"
                  className="ctx-menu-item danger"
                  role="menuitem"
                  onClick={() => {
                    const s = menu.s;
                    closeMenu();
                    setPendingDelete([s]);
                  }}
                >
                  <TrashIcon size={14} />
                  {tr("删除会话")}
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {pendingDelete && (() => {
        const allArchived = pendingDelete.every((s) => s.archived);
        const allDrafts = pendingDelete.every((s) => isDraftId(s.id));
        return (
        <div
          className="confirm-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPendingDelete(null);
          }}
        >
          <div className="confirm-box" role="alertdialog" aria-modal="true" aria-label={tr("删除会话")}>
            <div className="confirm-title">
              {pendingDelete.length > 1
                ? allDrafts
                  ? tr("删除 {n} 个新会话？", { n: pendingDelete.length })
                  : allArchived
                    ? tr("删除 {n} 个归档会话？", { n: pendingDelete.length })
                    : tr("删除 {n} 个会话？", { n: pendingDelete.length })
                : allDrafts
                  ? tr("删除这个新会话？")
                  : allArchived
                    ? tr("删除这个归档会话？")
                    : tr("删除这个会话？")}
            </div>
            <div className="confirm-desc">
              {allDrafts
                ? pendingDelete.length === 1
                  ? tr("「{name}」尚未发送消息，删除后将直接丢弃该草稿，无法恢复。", { name: pendingDelete[0].name })
                  : tr("{n} 个尚未发送消息的新会话草稿将被丢弃，无法恢复。", { n: pendingDelete.length })
                : pendingDelete.length === 1
                  ? tr("「{name}」的会话文件将被永久删除，无法恢复。", { name: pendingDelete[0].name })
                  : tr("{n} 个会话文件将被永久删除，无法恢复。", { n: pendingDelete.length })}
            </div>
            <div className="confirm-actions">
              <button type="button" className="confirm-btn" onClick={() => setPendingDelete(null)}>
                {tr("取消")}
              </button>
              <button
                type="button"
                className="confirm-btn danger"
                onClick={() => {
                  const list = pendingDelete;
                  setPendingDelete(null);
                  exitBulkProject();
                  onDeleteSessions(list);
                }}
              >
                {tr("删除")}
              </button>
            </div>
          </div>
        </div>
        );
      })()}
      {onOpenSettings && <AccountFooter onOpenSettings={onOpenSettings} />}
    </aside>
  );
}
