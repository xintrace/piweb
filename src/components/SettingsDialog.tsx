import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  fetchConfigBackup,
  fetchConfigSettings,
  fetchManageOverview,
  restartRpcHost,
  restoreConfigBackup,
  saveConfigSettings,
  trustProject,
  type ConfigFileState,
  type ConfigScope,
  type ConfigSettingsResponse,
  type ManageOverview,
} from "../api";
import {
  AgentIcon,
  AlertIcon,
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  CloseIcon,
  GlobeIcon,
  LayoutIcon,
  McpIcon,
  ModelIcon,
  PluginIcon,
  SkillIcon,
  ChevronRightIcon,
  type IconProps,
} from "./Icons";
import { ManagePanels, type ManageTabKey } from "./ManagePanels";
import { ModelsConfig } from "./ModelsConfig";
import { RemoteSettings } from "./RemoteSettings";
import { askConfirm } from "./ConfirmHost";
import { ConfigDetailNavigationContext, type ConfigDetailNavigation } from "./SettingsUi";
import { SettingSelect, type SettingOption } from "./SettingSelect";
import { LANGS, isLangPreference, useT, useLangPreference, setLangPreference, translate, getLang, translateServerError } from "../i18n";
import {
  CHAT_WIDTH_DEFAULT,
  CHAT_WIDTH_MAX,
  CHAT_WIDTH_MIN,
  FONT_SIZE_DEFAULT,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  TERMINAL_FONT_SIZE_DEFAULT,
  TERMINAL_FONT_SIZE_MAX,
  TERMINAL_FONT_SIZE_MIN,
  UI_FONT_SIZE_DEFAULT,
  UI_FONT_SIZE_MAX,
  UI_FONT_SIZE_MIN,
  clampChatWidth,
  clampFontSize,
  clampTerminalFontSize,
  clampUiFontSize,
  readThemePreference,
  sanitizeFontFamily,
  THEME_META,
  type StationPrefsPatch,
  type DoneSoundMode,
  type ThemePreference,
} from "../stationPrefs";
import { playDoneSound } from "../doneNotify";
import { VersionStatus, VersionSummary } from "./VersionStatus";

/** 非组件函数里使用的翻译（语言切换时组件会重渲染，渲染期调用可拿到最新语言） */
function g(zh: string, vars?: Record<string, string | number | null | undefined>): string {
  return translate(getLang(), zh, vars);
}

export type { StationPrefsPatch };

export interface ActiveSessionInfo {
  cwd: string;
  file: string;
  name: string;
}

interface SettingsDialogProps {
  cwd: string | null;
  activeSession: ActiveSessionInfo | null;
  knownCwds: string[];
  defaultCwd: string;
  sessionRunning: boolean;
  /** 侧栏展开时的宽度，用于把弹窗对齐到会话内容列而非整个视口 */
  sidebarOffset?: number;
  codeWrap: boolean;
  autoCollapse: boolean;
  /** 输入框历史/记忆灰字续写开关 */
  inputGhost: boolean;
  theme: ThemePreference;
  uiFontFamily: string;
  monoFontFamily: string;
  chatFontFamily: string;
  uiFontSize: number;
  fontSize: number;
  terminalFontSize: number;
  chatWidth: number;
  doneSound: DoneSoundMode;
  /** 打开时默认定位的页签（如引导页结束后的「模型」） */
  initialTab?: Tab;
  /** 手机端独立页面模式：全屏铺满、无遮罩，不再以弹窗呈现 */
  page?: boolean;
  /** 桌面 app 模式：版本检测（版本与更新分组）只在 app 端显示 */
  desktop?: boolean;
  /** 切换页签时通知父组件（用于同步 URL） */
  onTabChange?: (tab: Tab) => void;
  onApplyStation: (patch: StationPrefsPatch) => void;
  onClose: () => void;
}

type Tab = "general" | ManageTabKey | "remote";
export type SettingsTab = Tab;

const MANAGE_TAB_KEYS: string[] = ["models", "agents", "mcp", "skills", "plugins"];
const noopDetailTitle = () => {};
function isManageTabKey(tab: Tab): tab is ManageTabKey {
  return MANAGE_TAB_KEYS.includes(tab);
}
type FieldKind = "text" | "select" | "tri" | "number" | "tools";

interface FieldDef {
  path: string;
  label: string;
  kind: FieldKind;
  options?: SettingOption[];
  placeholder?: string;
  hint: string;
  wide?: boolean;
  /** tri 开关在 pi 中的内置默认值（未显式配置时展示用） */
  defaultValue?: boolean;
  /** 仅允许写入用户级 settings.json（如 httpProxy） */
  userOnly?: boolean;
}

const PI_DEFAULT_TOOLS = ["read", "bash", "edit", "write"];
const TOOL_DEFS = [
  { name: "read", desc: "读取文件" },
  { name: "bash", desc: "执行 shell 命令" },
  { name: "edit", desc: "编辑文件" },
  { name: "write", desc: "写入文件" },
  { name: "grep", desc: "搜索内容" },
  { name: "find", desc: "查找文件" },
  { name: "ls", desc: "列目录" },
  { name: "powershell", desc: "Windows shell" },
  { name: "codemode", desc: "脚本批量调用工具" },
  { name: "tool_search", desc: "发现并加载延迟工具" },
];
const TOOL_NAME_SET = new Set(TOOL_DEFS.map((t) => t.name));

/** 界面语言下拉中的语言自称（不随界面语言翻译） */
const LANG_LABELS: Record<string, string> = {
  zh: "简体中文",
  "zh-TW": "繁體中文",
  en: "English",
  ja: "日本語",
  ru: "Русский",
};

const UNSET_OPTION: SettingOption = {
  value: "",
  label: "继承默认",
  sub: "沿用上级配置或默认值",
};

const TRANSPORT_OPTIONS: SettingOption[] = [
  UNSET_OPTION,
  { value: "auto", label: "auto", sub: "默认" },
  { value: "sse", label: "sse", sub: "流式响应频繁中断时可尝试" },
  { value: "websocket", label: "websocket" },
  { value: "websocket-cached", label: "websocket-cached", sub: "带缓存优化" },
];

const NETWORK_FIELDS: FieldDef[] = [
  {
    path: "httpProxy",
    label: "HTTP 代理",
    kind: "text",
    wide: true,
    userOnly: true,
    placeholder: "例如 http://127.0.0.1:7890",
    hint: "仅可写入用户级 settings.json，重启 RPC host 生效。",
  },
  {
    path: "transport",
    label: "传输协议",
    kind: "select",
    options: TRANSPORT_OPTIONS,
    hint: "默认 auto；流式响应频繁中断时可尝试 sse。",
  },
  {
    path: "httpIdleTimeoutMs",
    label: "HTTP 空闲超时",
    kind: "text",
    placeholder: "毫秒数，或 disabled 表示不超时",
    hint: "毫秒；填 disabled 禁用超时。",
  },
];

const CODEMODE_OPTIONS: SettingOption[] = [
  UNSET_OPTION,
  { value: "on", label: "on", sub: "保留普通工具调用" },
  { value: "only", label: "only", sub: "仅能通过脚本调用工具" },
];


const SESSION_ADVANCED_FIELDS: FieldDef[] = [
  {
    path: "compaction.reserveTokens",
    label: "触发压缩预留 tokens",
    kind: "number",
    placeholder: "16384",
    hint: "可用上下文低于此值时触发压缩（默认 16384）。",
  },
  {
    path: "compaction.keepRecentTokens",
    label: "压缩后保留 tokens",
    kind: "number",
    placeholder: "20000",
    hint: "保留最近多少 token 不总结（默认 20000）。",
  },
  {
    path: "retry.maxRetries",
    label: "最大重试次数",
    kind: "number",
    placeholder: "3",
    hint: "单次请求最大重试次数（默认 3）。",
  },
];

const TOOL_ADVANCED_FIELDS: FieldDef[] = [
  {
    path: "images.autoResize",
    label: "发送前自动缩放图片",
    kind: "tri",
    defaultValue: true,
    hint: "最长边缩放到 2000px 以内再发送（默认开启）。",
  },
  {
    path: "images.blockImages",
    label: "禁止向模型发送图片",
    kind: "tri",
    defaultValue: false,
    hint: "不向模型发送图片。",
  },
];

// 常规页的高级设置分组：从「模型 / 会话 / 工具」页集中到这里
const GENERAL_ADVANCED_GROUPS: { key: string; title: string; fields: FieldDef[] }[] = [
  { key: "network", title: "网络与连接", fields: NETWORK_FIELDS },
  { key: "session", title: "压缩与重试", fields: SESSION_ADVANCED_FIELDS },
  { key: "tools", title: "图片发送", fields: TOOL_ADVANCED_FIELDS },
];

// 原「会话」「工具」页的基础配置项，合并到「常规」页（界面偏好之后、高级设置之前）
const SESSION_FIELDS: FieldDef[] = [
  {
    path: "compaction.enabled",
    label: "自动压缩上下文",
    kind: "tri",
    defaultValue: true,
    hint: "接近窗口上限时自动总结较早对话。",
  },
  {
    path: "retry.enabled",
    label: "临时失败自动重试",
    kind: "tri",
    defaultValue: true,
    hint: "遇到限流或网络抖动时自动重试。",
  },
];

const TOOL_FIELDS: FieldDef[] = [
  {
    path: "defaultTools",
    label: "默认启用的工具",
    kind: "tools",
    wide: true,
    hint: "点击切换；未选中的工具不开放给模型。",
  },
  {
    path: "enableSkillCommands",
    label: "技能斜杠命令",
    kind: "tri",
    defaultValue: true,
    hint: "允许技能注册为 /skill:name 命令。",
  },
  {
    path: "codemode.mode",
    label: "代码模式",
    kind: "select",
    options: CODEMODE_OPTIONS,
    hint: "允许模型用 JavaScript 批量调用工具；only 时仅能通过脚本调用。",
  },
];

// 左侧菜单：常规（界面+会话+工具合并）、模型在前，能力扩展（子代理/MCP/技能/插件）在后
// 快捷键一览（展示用，实际绑定见 App / Composer / Sidebar）
const SHORTCUTS: [string, string][] = [
  ["⌘ B", "展开 / 收起侧边栏"],
  ["⌘ K", "命令面板"],
  ["⌘ ,", "打开设置"],
  ["⌘ F", "搜索会话"],
  ["Enter", "发送消息"],
  ["Shift Enter", "换行"],
  ["Esc", "中止运行（优先关闭浮层/弹窗）/ 支持 keybindings.json 的 app.interrupt"],
  ["Q", "选中助手回复文字后按 Q 引用到输入框"],
  ["!", "执行 shell 命令（输入框开头）"],
  ["@", "引用项目文件"],
  ["/", "斜杠命令"],
];

interface NavItem {
  key: Tab;
  label: string;
  icon: ComponentType<IconProps>;
}

const NAV_ITEMS: NavItem[] = [
  { key: "general", label: "常规", icon: LayoutIcon },
  { key: "models", label: "模型", icon: ModelIcon },
  { key: "agents", label: "子代理", icon: AgentIcon },
  { key: "mcp", label: "MCP", icon: McpIcon },
  { key: "skills", label: "技能", icon: SkillIcon },
  { key: "plugins", label: "插件", icon: PluginIcon },
  { key: "remote", label: "远程", icon: GlobeIcon },
];

function isObj(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function cloneJsonObject(obj: Record<string, unknown>): Record<string, unknown> {
  try {
    return JSON.parse(JSON.stringify(obj)) as Record<string, unknown>;
  } catch {
    return { ...obj };
  }
}

type FieldValue = string | number | boolean | null | FieldValue[] | { [key: string]: FieldValue };

function getPath(obj: Record<string, unknown>, path: string): FieldValue | undefined {
  let cur: unknown = obj;
  for (const seg of path.split(".")) {
    if (!isObj(cur) || !Object.prototype.hasOwnProperty.call(cur, seg)) return undefined;
    cur = cur[seg];
  }
  return cur as FieldValue;
}

function hasPath(obj: Record<string, unknown>, path: string): boolean {
  let cur: unknown = obj;
  for (const seg of path.split(".")) {
    if (!isObj(cur) || !Object.prototype.hasOwnProperty.call(cur, seg)) return false;
    cur = cur[seg];
  }
  return true;
}

function setPath(obj: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  const segs = path.split(".");
  const root: Record<string, unknown> = { ...obj };
  const trail: { parent: Record<string, unknown>; key: string; node: Record<string, unknown> }[] = [];
  let cur = root;
  for (let i = 0; i < segs.length - 1; i += 1) {
    const seg = segs[i]!;
    const existing = cur[seg];
    const next: Record<string, unknown> = isObj(existing) ? { ...existing } : {};
    cur[seg] = next;
    trail.push({ parent: cur, key: seg, node: next });
    cur = next;
  }
  const last = segs[segs.length - 1]!;
  if (value === undefined) delete cur[last];
  else cur[last] = value;
  for (let i = trail.length - 1; i >= 0; i -= 1) {
    const item = trail[i]!;
    if (Object.keys(item.node).length === 0) delete item.parent[item.key];
  }
  return root;
}

function resolveToolList(list: unknown, base: string[]): string[] {
  if (!Array.isArray(list)) return base.slice();
  const entries = list.filter(
    (x): x is string => typeof x === "string" && x.trim() !== "",
  );
  const plain = entries.filter((e) => !e.startsWith("+") && !e.startsWith("-"));
  const set = new Set<string>(plain.length > 0 ? plain : base);
  for (const entry of entries) {
    if (entry.startsWith("+") && entry.length > 1) set.add(entry.slice(1));
    else if (entry.startsWith("-") && entry.length > 1) set.delete(entry.slice(1));
  }
  return [...set];
}

function isOverrideToolList(list: unknown): boolean {
  return Array.isArray(list) && list.some(
    (e) => typeof e === "string" && e !== "" && !e.startsWith("+") && !e.startsWith("-"),
  );
}

function sameToolSet(a: Iterable<string>, b: Iterable<string>): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size !== sb.size) return false;
  for (const name of sa) if (!sb.has(name)) return false;
  return true;
}

function orderedTools(names: Set<string>): string[] {
  const known = TOOL_DEFS.map((t) => t.name).filter((name) => names.has(name));
  const extras = [...names].filter((name) => !TOOL_NAME_SET.has(name)).sort();
  return [...known, ...extras];
}

// 只表达「值来自哪一层」，值本身已经在控件中展示；未显式设置时返回空，保持标签区干净
function sourceLabel(
  field: FieldDef,
  data: ConfigSettingsResponse | null,
  draft: Record<string, unknown>,
  scope: ConfigScope,
): string {
  if (!data || field.kind === "tools") return "";
  const ownScope = scope === "project" ? g("项目级") : g("用户级");
  if (hasPath(draft, field.path)) return ownScope;
  if (scope === "project" && hasPath(data.user.settings, field.path)) return g("继承用户级");
  return "";
}

function fieldInputValue(field: FieldDef, value: unknown): string {
  if (field.kind === "number") return typeof value === "number" ? String(value) : "";
  return typeof value === "string" ? value : "";
}

interface ChangeRow {
  path: string;
  label: string;
  before: string;
  after: string;
}

interface SavePayload {
  scope: ConfigScope;
  cwd: string | null;
  settings: Record<string, unknown>;
  baseMtime: number | null;
}

const FIELD_BY_PATH = new Map<string, FieldDef>();
for (const field of [...SESSION_FIELDS, ...TOOL_FIELDS]) FIELD_BY_PATH.set(field.path, field);
for (const group of GENERAL_ADVANCED_GROUPS) {
  for (const field of group.fields) FIELD_BY_PATH.set(field.path, field);
}
for (const field of NETWORK_FIELDS) FIELD_BY_PATH.set(field.path, field);
const EXTRA_FIELD_LABELS: Record<string, string> = {
  "compaction.enabled": "自动压缩上下文",
  "compaction.reserveTokens": "触发压缩预留 tokens",
  "compaction.keepRecentTokens": "压缩后保留 tokens",
  "retry.enabled": "临时失败自动重试",
  "retry.maxRetries": "最大重试次数",
};
for (const [path, label] of Object.entries(EXTRA_FIELD_LABELS)) {
  if (!FIELD_BY_PATH.has(path)) {
    const isNumber = path.startsWith("retry.") || path.startsWith("compaction.");
    FIELD_BY_PATH.set(path, {
      path,
      label,
      kind: isNumber ? "number" : "text",
      hint: "",
    });
  }
}

function flattenSettings(
  obj: Record<string, unknown>,
  prefix = "",
  out = new Map<string, unknown>(),
): Map<string, unknown> {
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isObj(value) && Object.keys(value).length > 0) flattenSettings(value, path, out);
    else out.set(path, value);
  }
  return out;
}

function formatChangeValue(path: string, value: unknown): string {
  if (value === undefined) return g("未设置");
  if (typeof value === "boolean") return value ? g("开") : g("关");
  if (Array.isArray(value)) return value.length > 0 ? value.join(" ") : "[]";
  if (value === null) return "null";
  if (typeof value === "object") return JSON.stringify(value);
  const field = FIELD_BY_PATH.get(path);
  if (field) {
    if (field.kind === "tri") return value ? g("开") : g("关");
    const opt = field.options?.find((o) => o.value === String(value));
    if (opt) return g(opt.label);
  }
  const str = String(value);
  return str.length > 46 ? `${str.slice(0, 45)}…` : str || '""';
}

function computeChanges(before: Record<string, unknown>, after: Record<string, unknown>): ChangeRow[] {
  const a = flattenSettings(before);
  const b = flattenSettings(after);
  const paths = Array.from(new Set([...a.keys(), ...b.keys()])).sort();
  const rows: ChangeRow[] = [];
  for (const path of paths) {
    const av = a.get(path);
    const bv = b.get(path);
    const beforeText = formatChangeValue(path, av);
    const afterText = formatChangeValue(path, bv);
    if (beforeText === afterText) continue;
    const field = FIELD_BY_PATH.get(path);
    rows.push({ path, label: g(field?.label ?? path), before: beforeText, after: afterText });
  }
  return rows;
}

function isFieldModified(
  field: FieldDef,
  draft: Record<string, unknown>,
  base: Record<string, unknown>,
): boolean {
  return JSON.stringify(getPath(draft, field.path) ?? null) !==
    JSON.stringify(getPath(base, field.path) ?? null);
}

function hasExplicitField(field: FieldDef, draft: Record<string, unknown>): boolean {
  return hasPath(draft, field.path);
}

// 打开设置时先用上次加载到的配置立即渲染，随后再后台静默刷新；
// 避免每次挂载弹窗都先显示整页加载态、重新走一遍 /api/config/settings。
let cachedConfigSettings: { cwd: string | null; data: ConfigSettingsResponse } | null = null;

export function SettingsDialog({
  cwd,
  activeSession,
  knownCwds,
  defaultCwd,
  sessionRunning,
  sidebarOffset = 0,
  codeWrap,
  autoCollapse,
  inputGhost,
  theme,
  uiFontFamily,
  monoFontFamily,
  chatFontFamily,
  uiFontSize,
  fontSize,
  terminalFontSize,
  chatWidth,
  doneSound,
  initialTab,
  page = false,
  desktop = false,
  onTabChange,
  onApplyStation,
  onClose,
}: SettingsDialogProps) {
  const tr = useT();
  const langPref = useLangPreference();
  const initialCached =
    cachedConfigSettings && cachedConfigSettings.cwd === cwd ? cachedConfigSettings.data : null;
  const [tab, setTab] = useState<Tab>(initialTab ?? "general");
  const [scope, setScope] = useState<ConfigScope>("user");
  const [data, setData] = useState<ConfigSettingsResponse | null>(initialCached);
  const [draft, setDraft] = useState<Record<string, unknown>>(() =>
    cloneJsonObject(initialCached?.user.settings ?? {}),
  );
  const [dirty, setDirty] = useState(false);
  const [manageDirty, setManageDirty] = useState<Record<string, boolean>>({});
  // 窄屏模型/配置面板的「列表 / 详情」单栏导航（回调保持稳定，避免子组件 effect 重跑）
  const [detailOpen, setDetailOpen] = useState(false);
  const openDetail = useCallback(() => setDetailOpen(true), []);
  const closeDetail = useCallback(() => setDetailOpen(false), []);
  const detailNav = useMemo<ConfigDetailNavigation>(
    () => ({ detailOpen, openDetail, closeDetail, reportDetailTitle: noopDetailTitle }),
    [detailOpen, openDetail, closeDetail],
  );
  const [loading, setLoading] = useState(!initialCached);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [restartInfo, setRestartInfo] = useState<{ scope: ConfigScope; cwd: string | null } | null>(null);
  const [restartPhase, setRestartPhase] = useState<"idle" | "arming" | "restarting" | "done">("idle");
  const [restartMsg, setRestartMsg] = useState("");
  const baseRef = useRef<Record<string, unknown>>(cloneJsonObject(initialCached?.user.settings ?? {}));
  const dataRef = useRef<ConfigSettingsResponse | null>(initialCached);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const [restoreCandidate, setRestoreCandidate] = useState<{
    scope: ConfigScope;
    cwd: string | null;
    backupMtime: number | null;
    changes: ChangeRow[];
  } | null>(null);

  const [stationMsg, setStationMsg] = useState<string | null>(null);
  /** 设置页「版本与更新」的检查信号：递增后让 VersionStatus 强制刷新并展开面板 */
  const [versionCheckTick, setVersionCheckTick] = useState(0);
  const [trustingProject, setTrustingProject] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState<Record<string, boolean>>({});

  const [manageData, setManageData] = useState<ManageOverview | null>(null);
  const [manageLoading, setManageLoading] = useState(true);
  const [restartAllBusy, setRestartAllBusy] = useState(false);
  const [manageReloadHint, setManageReloadHint] = useState(false);
  const manageCwdRef = useRef<string | null>(null);

  const currentFile: ConfigFileState | null =
    scope === "project" ? (data?.project ?? null) : (data?.user ?? null);
  const isManageTab = isManageTabKey(tab);
  const isModelLibTab = tab === "models";
  const isConfigTab = tab === "general";
  const isRemoteTab = tab === "remote";

  const manageNotify = useCallback((msg: string) => {
    setStatus(msg);
    setError(null);
    setManageReloadHint(true);
  }, []);

  const manageReportError = useCallback((e: unknown) => {
    setError(e instanceof Error ? e.message : String(e));
    setStatus(null);
  }, []);

  const reloadManage = useCallback(async (): Promise<ManageOverview | null> => {
    try {
      const res = await fetchManageOverview(cwd);
      setManageData(res);
      // 关闭/启用模型会改变可用模型列表，同步刷新候选（不改动未保存的草稿）
      void fetchConfigSettings(cwd)
        .then((cfg) => {
          setData((prev) => (prev ? { ...prev, models: cfg.models, modelsSource: cfg.modelsSource } : prev));
        })
        .catch(() => {});
      setError(null);
      return res;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [cwd]);

  useEffect(() => {
    if (!isManageTabKey(tab)) return;
    if (manageData && manageCwdRef.current === cwd) return;
    manageCwdRef.current = cwd;
    let alive = true;
    setManageLoading(true);
    fetchManageOverview(cwd)
      .then((res) => {
        if (alive) setManageData(res);
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (alive) setManageLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [tab, cwd, manageData]);

  async function applyProjectRestart() {
    if (!cwd) return;
    const runningHosts = (data?.hosts ?? []).filter((h) => h.cwd === cwd && h.running);
    if (runningHosts.length > 0) {
      if (!(await askConfirm(tr("当前项目有 {n} 个会话正在输出，重启会中断这些输出（会话记录不会丢失），确定继续？", { n: runningHosts.length }), { danger: true }))) return;
    }
    setRestartAllBusy(true);
    setStatus(null);
    setError(null);
    try {
      const res = await restartRpcHost(cwd);
      setManageReloadHint(false);
      setStatus(tr("已重启当前项目的 {n} 个 RPC host，新配置已生效", { n: res.restarted }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRestartAllBusy(false);
    }
  }

  function markChanged() {
    setDirty(true);
    setStatus(null);
    setError(null);
    setRestoreCandidate(null);
  }

  function applyLoaded(res: ConfigSettingsResponse, targetScope: ConfigScope) {
    const actualScope: ConfigScope = targetScope === "project" && !res.project ? "user" : targetScope;
    setScope(actualScope);
    const file = actualScope === "project" ? res.project : res.user;
    const base = file?.settings ?? {};
    const cloned = cloneJsonObject(base);
    baseRef.current = cloneJsonObject(base);
    setDraft(cloned);
    setDirty(false);
    setStatus(null);
    setRestoreCandidate(null);
    setRestartInfo(null);
    setRestartPhase("idle");
    setRestartMsg("");
  }

  async function loadConfig(targetScope: ConfigScope = scope, opts: { background?: boolean } = {}) {
    const background = Boolean(opts.background && dataRef.current);
    if (!background) setLoading(true);
    setError(null);
    try {
      const res = await fetchConfigSettings(cwd);
      dataRef.current = res;
      cachedConfigSettings = { cwd, data: res };
      setData(res);
      // 后台刷新不覆盖用户正在编辑的草稿
      if (!background || !dirtyRef.current) applyLoaded(res, targetScope);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (!background) setLoading(false);
    }
  }

  useEffect(() => {
    // 有缓存时先展示缓存并后台刷新，只有首次没有数据时才显示整页“加载中”
    void loadConfig("user", { background: Boolean(dataRef.current) });
    // 打开对话框或切换项目目录时重新读取；scope 由用户操作驱动，不在此处作为依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwd]);

  useEffect(() => {
    dataRef.current = data;
    if (data) cachedConfigSettings = { cwd, data };
    // 仅在数据变化时同步缓存；cwd 变化本身不代表旧数据属于新目录
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  async function requestClose() {
    const anyDirty = dirty || Object.values(manageDirty).some(Boolean);
    if (anyDirty && !(await askConfirm(tr("有未保存的修改，确定关闭设置？"), { danger: true }))) return;
    onClose();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        requestClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function changeScope(next: ConfigScope) {
    if (next === scope) return;
    if (next === "project" && !data?.project) return;
    if (dirty && !(await askConfirm(tr("当前作用域有未保存的修改，切换会丢弃这些修改，确定继续？"), { danger: true }))) return;
    const nextFile = next === "project" ? data?.project : data?.user;
    const base = nextFile?.settings ?? {};
    const cloned = cloneJsonObject(base);
    baseRef.current = cloneJsonObject(base);
    setScope(next);
    setDraft(cloned);
    setDirty(false);
    setError(null);
    setStatus(null);
    setRestoreCandidate(null);
    setRestartInfo(null);
    setRestartPhase("idle");
    setRestartMsg("");
  }

  const handleManageDirty = useCallback((tabKey: string, isDirty: boolean) => {
    setManageDirty((prev) => ((prev[tabKey] ?? false) === isDirty ? prev : { ...prev, [tabKey]: isDirty }));
  }, []);

  const handleModelsDirty = useCallback((isDirty: boolean) => {
    handleManageDirty("models", isDirty);
  }, [handleManageDirty]);

  const handleModelsSaved = useCallback(() => {
    void fetchConfigSettings(cwd)
      .then((cfg) => {
        setData((prev) => (prev ? { ...prev, models: cfg.models, modelsSource: cfg.modelsSource } : prev));
      })
      .catch(() => {});
    void reloadManage();
  }, [cwd, reloadManage]);

  function switchTab(next: Tab) {
    if (next === tab) return;
    const currentDirty = dirty || Boolean(manageDirty[tab]);
    const performSwitch = () => {
      setError(null);
      setStatus(null);
      setManageReloadHint(false);
      if (next === "general") setStationMsg(null);
      if (currentDirty) {
        // 丢弃旧页草稿后清掉对应脏标记
        setManageDirty((prev) => (prev[tab] ? { ...prev, [tab]: false } : prev));
      }
      setDetailOpen(false);
      setTab(next);
      onTabChange?.(next);
    };
    if (!currentDirty) {
      performSwitch();
      return;
    }
    void askConfirm(tr("当前页有未保存的修改，切换标签页将丢弃这些修改，确定继续？"), { danger: true }).then((ok) => {
      if (ok) performSwitch();
    });
  }

  // 计算字段当前生效值：当前作用域草稿 → 用户级（项目作用域继承时）→ pi 内置默认
  function effectiveFieldValue(field: FieldDef): unknown {
    if (hasPath(draft, field.path)) return getPath(draft, field.path);
    if (scope === "project" && data && hasPath(data.user.settings, field.path)) {
      return getPath(data.user.settings, field.path);
    }
    return field.kind === "tri" ? (field.defaultValue ?? false) : undefined;
  }

  function updateField(field: FieldDef, input: string) {
    let value: unknown;
    if (field.kind === "number") {
      if (input.trim() === "") value = undefined;
      else {
        const n = Number(input);
        if (!Number.isFinite(n)) return;
        value = n;
      }
    } else if (field.path === "httpIdleTimeoutMs") {
      const raw = input.trim();
      if (raw === "") value = undefined;
      else if (raw === "disabled") value = "disabled";
      else {
        const n = Number(raw);
        value = Number.isFinite(n) ? n : raw;
      }
    } else {
      value = input === "" ? undefined : input;
    }
    setDraft((prev) => setPath(prev, field.path, value));
    markChanged();
  }

  function toggleTriField(field: FieldDef) {
    if (field.userOnly && scope === "project") return;
    const next = !effectiveFieldValue(field);
    setDraft((prev) => setPath(prev, field.path, next));
    markChanged();
  }

  function toggleAdvanced(key: string, currentOpen: boolean) {
    setAdvancedOpen((prev) => ({ ...prev, [key]: !currentOpen }));
  }

  function inheritedTools(): string[] {
    if (scope !== "project") return PI_DEFAULT_TOOLS.slice();
    return resolveToolList(data?.user.settings.defaultTools, PI_DEFAULT_TOOLS);
  }

  function toggleTool(name: string) {
    const inherited = inheritedTools();
    const currentList = draft.defaultTools;
    const selected = new Set(resolveToolList(currentList, inherited));
    if (selected.has(name)) selected.delete(name);
    else selected.add(name);

    let nextValue: string[] | undefined;
    if (isOverrideToolList(currentList)) {
      nextValue = sameToolSet(selected, inherited) ? undefined : orderedTools(selected);
    } else {
      const added = orderedTools(selected).filter((n) => !inherited.includes(n));
      const removed = orderedTools(new Set(inherited)).filter((n) => !selected.has(n));
      const delta = [...added.map((n) => `+${n}`), ...removed.map((n) => `-${n}`)];
      nextValue = delta.length > 0 ? delta : undefined;
    }
    setDraft((prev) => setPath(prev, "defaultTools", nextValue));
    markChanged();
  }

  function resetField(field: FieldDef) {
    setDraft((prev) => setPath(prev, field.path, undefined));
    markChanged();
  }

  function prepareSave() {
    setError(null);
    setStatus(null);
    if (scope === "project" && !data?.project) {
      setError(tr("当前没有可用的项目目录"));
      return;
    }
    if (!currentFile) {
      setError(tr("配置尚未加载完成"));
      return;
    }
    setRestoreCandidate(null);
    void commitSave({
      scope,
      cwd,
      settings: draft,
      baseMtime: currentFile.mtime,
    });
  }

  function applySavedFile(saved: {
    scope: ConfigScope;
    file: ConfigFileState;
    hosts?: ConfigSettingsResponse["hosts"];
  }, message: string) {
    setData((prev) => {
      if (!prev) return prev;
      const next = saved.scope === "project"
        ? { ...prev, project: saved.file }
        : { ...prev, user: saved.file };
      return saved.hosts ? { ...next, hosts: saved.hosts } : next;
    });
    const nextDraft = cloneJsonObject(saved.file.settings);
    baseRef.current = cloneJsonObject(saved.file.settings);
    setDraft(nextDraft);
    setDirty(false);
    setRestoreCandidate(null);
    setStatus(message);
    setRestartInfo({ scope: saved.scope, cwd: saved.scope === "project" ? cwd : null });
    setRestartPhase("idle");
    setRestartMsg("");
  }

  async function commitSave(pending: SavePayload) {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await saveConfigSettings({
        scope: pending.scope,
        cwd: pending.cwd,
        settings: pending.settings,
        baseMtime: pending.baseMtime,
      });
      const hadExisting = Boolean(currentFile?.exists);
      applySavedFile(
        saved,
        tr("已保存到 {path}{suffix}", {
          path: saved.file.path,
          suffix: hadExisting ? tr("（原文件已备份为 .bak）") : "",
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  async function beginRestoreBackup() {
    if (!currentFile) return;
    setError(null);
    setStatus(null);
    try {
      const { backup } = await fetchConfigBackup(scope, cwd);
      if (!backup.exists) {
        setError(tr("还没有可恢复的备份文件（保存一次后会自动生成 settings.json.bak）"));
        return;
      }
      if (backup.error) {
        setError(tr("备份文件无法解析：{error}", { error: backup.error }));
        return;
      }
      setRestoreCandidate({
        scope,
        cwd,
        backupMtime: backup.mtime,
        changes: computeChanges(currentFile.settings, backup.settings),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function confirmRestoreBackup() {
    if (!restoreCandidate || !currentFile || saving) return;
    setSaving(true);
    setError(null);
    try {
      const restored = await restoreConfigBackup({
        scope: restoreCandidate.scope,
        cwd: restoreCandidate.cwd,
        baseMtime: currentFile.mtime,
      });
      applySavedFile(restored, tr("已从 .bak 恢复上次配置（恢复前的文件已轮换到 .bak）"));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  function restartTargetHosts() {
    if (!restartInfo) return [];
    const hosts = (data?.hosts ?? []).filter((h) => !String(h.key).startsWith("new:"));
    if (restartInfo.scope === "user") return hosts;
    return hosts.filter((h) => restartInfo.cwd && h.cwd === restartInfo.cwd);
  }

  function restartNeedsConfirm() {
    if (!restartInfo) return false;
    const affected = restartTargetHosts();
    if (affected.some((h) => h.running)) return true;
    return (
      restartInfo.scope === "project" &&
      Boolean(activeSession && activeSession.cwd === restartInfo.cwd && sessionRunning)
    );
  }

  async function handleRestart() {
    if (!restartInfo) return;
    if (restartPhase === "idle" && restartNeedsConfirm()) {
      setRestartPhase("arming");
      return;
    }
      const targetScope = restartInfo.scope;
      const targetCwd = restartInfo.cwd;
      const noHostMsg = targetScope === "user"
        ? tr("当前没有需要重启的 RPC host")
        : tr("当前项目没有需要重启的 RPC host");
      setRestartPhase("restarting");
      setError(null);
      setRestartMsg("");
      try {
        const res = await restartRpcHost(targetScope === "user" ? null : targetCwd);
        setRestartPhase("done");
        const parts: string[] = [
          res.restarted > 0 ? tr("已重启 {n} 个 RPC host", { n: res.restarted }) : noHostMsg,
        ];
      if (res.skipped > 0) parts.push(tr("{n} 个新会话草稿不受影响，新会话会读取新配置", { n: res.skipped }));
      setRestartMsg(parts.join(tr("；")));
    } catch (e) {
      setRestartPhase("idle");
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  // 界面偏好全部即时写入 localStorage（onApplyStation 内部已做持久化），无需二次确认
  function resetStation() {
    onApplyStation({
      defaultCwd: "",
      codeWrap: false,
      autoCollapse: false,
      inputGhost: true,
      theme: "auto",
      uiFontFamily: "",
      monoFontFamily: "",
      chatFontFamily: "",
      uiFontSize: UI_FONT_SIZE_DEFAULT,
      fontSize: FONT_SIZE_DEFAULT,
      terminalFontSize: TERMINAL_FONT_SIZE_DEFAULT,
      chatWidth: CHAT_WIDTH_DEFAULT,
      doneSound: "always",
    });
    setStationMsg(tr("已恢复默认界面设置"));
  }

  async function handleTrustProject() {
    const targetCwd = cwd ?? data?.cwd ?? activeSession?.cwd;
    if (!targetCwd || trustingProject) return;
    setTrustingProject(true);
    setError(null);
    setStatus(null);
    try {
      await trustProject(targetCwd);
      // 只刷新 trust / hosts 等数据，不重置用户正在编辑的 draft
      const res = await fetchConfigSettings(cwd);
      setData(res);
      setStatus(tr("已信任该项目；重启 RPC host 后项目配置才会被 pi 加载。"));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setTrustingProject(false);
    }
  }

  function renderScopeRow(extraActions?: ReactNode) {
    return (
      <div className="set-scope-row">
        <fieldset className="set-seg" aria-label={tr("配置作用域")}>
          <button
            type="button"
            className={scope === "user" ? "on" : ""}
            title={data?.user.path ? tr("用户级配置：{path}", { path: data.user.path }) : undefined}
            onClick={() => changeScope("user")}
          >
            {tr("用户级")}
          </button>
          <button
            type="button"
            className={scope === "project" ? "on" : ""}
            disabled={!data?.project}
            title={data?.project?.path ?? (data?.project ? tr("编辑当前项目的 .pi/settings.json") : tr("先打开一个会话以编辑项目配置"))}
            onClick={() => changeScope("project")}
          >
            {tr("当前项目")}
          </button>
        </fieldset>
        <span className="set-head-spacer" />
        {extraActions}
        {isConfigTab && currentFile?.exists && (
          <button
            type="button"
            className="set-mini-btn"
            disabled={loading || saving || !currentFile.backup?.exists}
            title={
              currentFile.backup?.exists
                ? tr("用上次 .bak 备份（{time}）覆盖当前文件", {
                    time: currentFile.backup.mtime ? new Date(currentFile.backup.mtime).toLocaleString() : tr("时间未知"),
                  })
                : tr("还没有备份文件；保存一次后会自动生成 settings.json.bak")
            }
            onClick={() => void beginRestoreBackup()}
          >
            {tr("恢复备份")}
          </button>
        )}
      </div>
    );
  }

  function renderTrustBanner() {
    if (scope !== "project" || !data || data.trust === true) return null;
    return (
      <div className="set-banner warn set-trust-banner">
        <span className="set-trust-text">
          {data.trust === false
            ? tr("该项目已被拒绝信任，pi 不会加载项目配置。")
            : tr("项目尚未信任；RPC 模式下不会自动加载项目配置。")}
          {tr("授权后重启 RPC host 生效。")}
        </span>
        <button
          type="button"
          className="set-mini-btn"
          disabled={trustingProject || !(cwd ?? data.cwd)}
          onClick={() => void handleTrustProject()}
        >
          {trustingProject ? tr("授权中…") : tr("信任此项目")}
        </button>
      </div>
    );
  }

  function renderToolChips() {
    const inherited = inheritedTools();
    const selected = new Set(resolveToolList(draft.defaultTools, inherited));
    const extras = new Set<string>();
    for (const name of [...inherited, ...selected]) {
      if (!TOOL_NAME_SET.has(name)) extras.add(name);
    }
    const allTools = [
      ...TOOL_DEFS,
      ...[...extras].sort().map((name) => ({ name, desc: tr("来自当前配置") })),
    ];
    return (
      <fieldset className="set-tools" aria-label={tr("默认启用的工具")}>
        {allTools.map((tool) => {
          const on = selected.has(tool.name);
          return (
            <button
              key={tool.name}
              type="button"
              className={`set-tool-chip ${on ? "on" : ""}`}
              aria-pressed={on}
              title={tr(tool.desc)}
              onClick={() => toggleTool(tool.name)}
            >
              <span className="set-tool-dot" />
              {tool.name}
            </button>
          );
        })}
      </fieldset>
    );
  }

  function renderField(field: FieldDef) {
    const value = getPath(draft, field.path);
    const disabled = Boolean(field.userOnly && scope === "project");
    const src = disabled ? tr("仅用户级可配置") : sourceLabel(field, data, draft, scope);
    const wide = Boolean(field.wide) || field.kind === "tools";
    const modified = isFieldModified(field, draft, baseRef.current);
    const explicit = hasExplicitField(field, draft);
    const hint = tr(field.hint);

    let control: ReactNode;
    if (field.kind === "tools") {
      control = renderToolChips();
    } else if (field.kind === "tri") {
      const on = Boolean(effectiveFieldValue(field));
      control = (
        <div className="set-switch-row">
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={tr(field.label)}
            className={`set-switch ${on ? "on" : ""}`}
            disabled={disabled}
            onClick={() => toggleTriField(field)}
          >
            <span className="set-switch-knob" />
          </button>
          <span className="set-switch-text">{on ? tr("开") : tr("关")}</span>
        </div>
      );
    } else if (field.kind === "select") {
      control = (
        <SettingSelect
          value={fieldInputValue(field, value)}
          options={field.options ?? [UNSET_OPTION]}
          onChange={(next) => updateField(field, next)}
          ariaLabel={field.label}
        />
      );
    } else {
      control = (
        <input
          value={fieldInputValue(field, value)}
          placeholder={field.placeholder ? tr(field.placeholder) : ""}
          inputMode={field.kind === "number" ? "numeric" : undefined}
          aria-label={tr(field.label)}
          disabled={disabled}
          onChange={(e) => updateField(field, e.target.value)}
        />
      );
    }

    return (
      <div
        key={field.path}
        data-field-path={field.path}
        className={`set-field ${wide ? "wide" : ""} ${field.kind === "tools" ? "free" : ""}`}
      >
        <div className="set-field-head">
          <span className="set-field-label">
            {modified && <span className="set-field-dot" title={tr("已修改")} />}
            {tr(field.label)}
          </span>
          <HintDot text={hint} />
          {src && (
            <span className="set-field-src" title={src}>
              {src}
            </span>
          )}
          {explicit && !disabled && (
            <button
              type="button"
              className="set-field-reset"
              title={tr("清除此项的显式配置，恢复继承 / 默认")}
              onClick={() => resetField(field)}
            >
              {scope === "project" ? tr("恢复继承") : tr("恢复默认")}
            </button>
          )}
        </div>
        <div className="set-field-control">
          {control}
        </div>
      </div>
    );
  }

  function renderStationFields() {
    return (
      <>
        <div className="set-fields set-fields-station">
          <div className="set-field free theme-field">
            <div className="set-field-head">
              <span className="set-field-label">{tr("外观主题")}</span>
              <HintDot text={tr("护眼主题采用低饱和柔和底色；跟随系统会随操作系统深浅色设置自动切换，保存在当前浏览器。")} />
            </div>
            <div className="set-field-control">
              <div className="theme-grid" role="group" aria-label={tr("外观主题")}>
                {THEME_META.map((meta) => {
                  const active = theme === meta.id;
                  const isAuto = meta.scheme === "auto";
                  const previewBg = isAuto
                    ? "linear-gradient(90deg, #fafafa 0 50%, #212226 50% 100%)"
                    : meta.bg;
                  return (
                    <button
                      key={meta.id}
                      type="button"
                      className={`theme-card${active ? " on" : ""}`}
                      aria-pressed={active}
                      onClick={() => {
                        onApplyStation({ theme: readThemePreference(meta.id) });
                        setStationMsg(null);
                      }}
                    >
                      <span className="theme-preview" style={{ background: previewBg }}>
                        {isAuto ? (
                          <span className="theme-preview-pair">
                            <span className="theme-preview-mini" style={{ background: "#ffffff" }}>
                              <span className="theme-preview-line" style={{ background: "#1f2328", width: "75%" }} />
                              <span className="theme-preview-accent" style={{ background: "#2563eb" }} />
                            </span>
                            <span className="theme-preview-mini" style={{ background: "#2b2d34" }}>
                              <span className="theme-preview-line" style={{ background: "#e6e8ec", width: "75%" }} />
                              <span className="theme-preview-accent" style={{ background: "#7cb0ff" }} />
                            </span>
                          </span>
                        ) : (
                          <span className="theme-preview-panel" style={{ background: meta.panel }}>
                            <span className="theme-preview-line" style={{ background: meta.text, width: "72%" }} />
                            <span className="theme-preview-line" style={{ background: meta.text, width: "48%", opacity: 0.55 }} />
                            <span className="theme-preview-accent" style={{ background: meta.accent }} />
                          </span>
                        )}
                      </span>
                      <span className="theme-card-name">
                        <span>{tr(meta.label)}</span>
                        {active && <CheckIcon />}
                      </span>
                      <span className="theme-card-sub">{tr(meta.sub)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <div className="set-field">
            <div className="set-field-head">
              <span className="set-field-label">{tr("界面语言")}</span>
              <HintDot text={tr("界面显示语言，保存在当前浏览器。")} />
            </div>
            <div className="set-field-control">
              <SettingSelect
                value={langPref}
                options={[
                  { value: "system", label: tr("跟随系统") },
                  ...LANGS.map((code) => ({ value: code, label: LANG_LABELS[code] })),
                ]}
                onChange={(v) => setLangPreference(isLangPreference(v) ? v : "system")}
                ariaLabel={tr("界面语言")}
              />
            </div>
          </div>
          <NumberSetting
            className="set-font-row"
            label="界面字体与字号"
            hint="输入本机已安装的字体名称，多个字体用逗号分隔，留空使用默认字体；作用于侧栏、设置、消息正文等界面文字。字号整体缩放侧栏、工具栏、设置等界面文字（12–18px）。"
            min={UI_FONT_SIZE_MIN}
            max={UI_FONT_SIZE_MAX}
            step={1}
            value={uiFontSize}
            defaultValue={UI_FONT_SIZE_DEFAULT}
            prefix={
              <FontFamilyInput
                label="界面字体"
                placeholder="PingFang SC, Microsoft YaHei"
                presets={UI_FONT_PRESETS}
                fallback="sans"
                value={uiFontFamily}
                onCommit={(next) => {
                  onApplyStation({ uiFontFamily: next });
                  setStationMsg(null);
                }}
              />
            }
            onCommit={(next) => {
              onApplyStation({ uiFontSize: clampUiFontSize(next) });
              setStationMsg(null);
            }}
          />
          <NumberSetting
            className="set-font-row"
            label="正文字体与字号"
            hint="输入本机已安装的字体名称，多个字体用逗号分隔，留空使用默认字体；作用于消息正文 Markdown 与聊天气泡。字号调整消息正文与聊天气泡字号（12–20px）。"
            min={FONT_SIZE_MIN}
            max={FONT_SIZE_MAX}
            step={1}
            value={fontSize}
            defaultValue={FONT_SIZE_DEFAULT}
            prefix={
              <FontFamilyInput
                label="正文字体"
                placeholder="PingFang SC, Noto Serif SC"
                presets={CHAT_FONT_PRESETS}
                fallback="sans"
                value={chatFontFamily}
                onCommit={(next) => {
                  onApplyStation({ chatFontFamily: next });
                  setStationMsg(null);
                }}
              />
            }
            onCommit={(next) => {
              onApplyStation({ fontSize: clampFontSize(next) });
              setStationMsg(null);
            }}
          />
          <NumberSetting
            className="set-font-row"
            label="代码字体与终端字号"
            hint="输入本机已安装的字体名称，多个字体用逗号分隔，留空使用默认字体；作用于代码块、工具输出与终端等等宽内容。字号调整终端文字大小（10–20px），修改后终端会自动重排。"
            min={TERMINAL_FONT_SIZE_MIN}
            max={TERMINAL_FONT_SIZE_MAX}
            step={1}
            value={terminalFontSize}
            defaultValue={TERMINAL_FONT_SIZE_DEFAULT}
            prefix={
              <FontFamilyInput
                label="代码字体"
                placeholder="JetBrains Mono, Fira Code"
                presets={MONO_FONT_PRESETS}
                fallback="mono"
                value={monoFontFamily}
                onCommit={(next) => {
                  onApplyStation({ monoFontFamily: next });
                  setStationMsg(null);
                }}
              />
            }
            onCommit={(next) => {
              onApplyStation({ terminalFontSize: clampTerminalFontSize(next) });
              setStationMsg(null);
            }}
          />
          <NumberSetting
            label="内容最大宽度"
            hint="调整消息流与输入框列的最大宽度（720–1440px）。"
            min={CHAT_WIDTH_MIN}
            max={CHAT_WIDTH_MAX}
            step={20}
            value={chatWidth}
            defaultValue={CHAT_WIDTH_DEFAULT}
            onCommit={(next) => {
              onApplyStation({ chatWidth: clampChatWidth(next) });
              setStationMsg(null);
            }}
          />
          <div className="set-field">
            <div className="set-field-head">
              <span className="set-field-label">{tr("代码块自动换行")}</span>
              <HintDot text={tr("仅保存在当前浏览器。")} />
            </div>
            <div className="set-field-control">
              <SettingSelect
                value={codeWrap ? "wrap" : "nowrap"}
                options={[
                  { value: "wrap", label: tr("自动换行") },
                  { value: "nowrap", label: tr("横向滚动") },
                ]}
                onChange={(v) => {
                  onApplyStation({ codeWrap: v === "wrap" });
                  setStationMsg(null);
                }}
                ariaLabel={tr("代码块自动换行")}
              />
            </div>
          </div>
          <div className="set-field">
            <div className="set-field-head">
              <span className="set-field-label">{tr("默认新会话目录")}</span>
              <HintDot text={tr("设置后新建会话默认使用此目录；不设置则默认使用当前会话所在目录。")} />
            </div>
            <div className="set-field-control">
              <input
                list="set-known-cwds"
                value={defaultCwd}
                placeholder={tr("例如 /Users/you/code/project")}
                aria-label={tr("默认新会话目录")}
                onChange={(e) => {
                  onApplyStation({ defaultCwd: e.target.value });
                  setStationMsg(null);
                }}
              />
              <datalist id="set-known-cwds">
                {knownCwds.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              {defaultCwd && (
                <button
                  type="button"
                  className="set-mini-btn"
                  onClick={() => {
                    onApplyStation({ defaultCwd: "" });
                    setStationMsg(null);
                  }}
                >
                  {tr("清空")}
                </button>
              )}
            </div>
          </div>
          <div className="set-field">
            <div className="set-field-head">
              <span className="set-field-label">{tr("任务完成提示音")}</span>
              <HintDot text={tr("会话一轮任务结束时播放提示音；离开标签页期间完成的会话还会在浏览器标签图标上显示绿色对勾标记。仅保存在当前浏览器。")} />
            </div>
            <div className="set-field-control">
              <SettingSelect
                value={doneSound}
                options={[
                  { value: "always", label: tr("总是播放") },
                  { value: "background", label: tr("仅切到后台时播放") },
                  { value: "off", label: tr("不播放") },
                ]}
                onChange={(v) => {
                  onApplyStation({ doneSound: v === "background" || v === "off" ? v : "always" });
                  setStationMsg(null);
                }}
                ariaLabel={tr("任务完成提示音")}
              />
              <button type="button" className="set-mini-btn" onClick={() => playDoneSound(true)}>
                {tr("试听")}
              </button>
            </div>
          </div>
          <div className="set-field">
            <div className="set-field-head">
              <span className="set-field-label">{tr("自动折叠思考与工具")}</span>
              <HintDot text={tr("开启后，每轮的思考过程与工具调用（如 bash）会合并折叠为一个「思考与工具」组；运行中和已结束的对话都默认收起，点击组头可随时展开。仅保存在当前浏览器。")} />
            </div>
            <div className="set-field-control">
              <div className="set-switch-row">
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoCollapse}
                  aria-label={tr("自动折叠思考与工具")}
                  className={`set-switch ${autoCollapse ? "on" : ""}`}
                  onClick={() => {
                    onApplyStation({ autoCollapse: !autoCollapse });
                    setStationMsg(null);
                  }}
                >
                  <span className="set-switch-knob" />
                </button>
              </div>
            </div>
          </div>
          <div className="set-field">
            <div className="set-field-head">
              <span className="set-field-label">{tr("输入历史续写")}</span>
              <HintDot text={tr("开启后，输入时根据历史输入与 pi-memory 记忆显示灰色续写提示，按 Tab 或 → 接受，按 Esc 忽略。仅保存在当前浏览器。")} />
            </div>
            <div className="set-field-control">
              <div className="set-switch-row">
                <button
                  type="button"
                  role="switch"
                  aria-checked={inputGhost}
                  aria-label={tr("输入历史续写")}
                  className={`set-switch ${inputGhost ? "on" : ""}`}
                  onClick={() => {
                    onApplyStation({ inputGhost: !inputGhost });
                    setStationMsg(null);
                  }}
                >
                  <span className="set-switch-knob" />
                </button>
              </div>
            </div>
          </div>
        </div>
        <div className="set-station-actions">
          <button type="button" className="btn" onClick={resetStation}>
            {tr("恢复默认界面设置")}
          </button>
          {stationMsg && <span className="set-status-inline">{stationMsg}</span>}
        </div>
      </>
    );
  }

  // 可折叠分组头：箭头 + 标题（可选右侧说明气泡与附加内容，并列放置避免按钮嵌套）
  function renderGroupHead(key: string, label: string, open: boolean, hint?: string, meta?: ReactNode) {
    return (
      <div className="set-group-head">
        <button
          type="button"
          className="set-group-toggle"
          aria-expanded={open}
          onClick={() => toggleAdvanced(key, open)}
        >
          <span className={`set-advanced-caret ${open ? "open" : ""}`} aria-hidden="true"><ChevronRightIcon size={12} /></span>
          <span>{tr(label)}</span>
        </button>
        {hint && <HintDot text={tr(hint)} />}
        {meta}
      </div>
    );
  }

  function renderFieldGroup(key: string, label: string, fields: FieldDef[], defaultOpen = false) {
    const open = advancedOpen[key] ?? defaultOpen;
    return (
      <div className="set-group">
        {renderGroupHead(key, label, open)}
        {open && <div className="set-fields">{fields.map(renderField)}</div>}
      </div>
    );
  }

  // 键盘快捷键放在常规页底部，版本与更新紧随其后
  function renderShortcuts() {
    const shortcutsOpen = advancedOpen.shortcuts ?? false;
    return (
      <div className="set-group">
        {renderGroupHead("shortcuts", "键盘快捷键（界面任意位置可用）", shortcutsOpen)}
        {shortcutsOpen && (
          <div className="set-kbd-list set-advanced-body">
            {SHORTCUTS.map(([keys, desc]) => (
              <div className="set-kbd-row" key={keys}>
                <span className="set-kbd-keys">
                  {keys.split(" ").map((k) => (
                    <kbd key={k}>{k}</kbd>
                  ))}
                </span>
                <span className="set-kbd-desc">{tr(desc)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // 常规页：界面 / 会话 / 工具默认展开、可收起；高级设置默认收起
  function renderGeneralTab() {
    const stationOpen = advancedOpen["sec-station"] ?? true;
    const advOpen = advancedOpen["sec-advanced"] ?? false;
    return (
      <>
        <div className="set-group set-group-first">
          {renderGroupHead("sec-station", "界面", stationOpen)}
          {stationOpen && renderStationFields()}
        </div>
        {loading && !data ? (
          <div className="set-empty">{tr("加载中…")}</div>
        ) : data ? (
          <>
            {renderScopeRow()}
            {renderTrustBanner()}
            {currentFile?.error && (
              <div className="set-banner warn">
                {tr("原文件解析失败：{error}。可从 .bak 恢复备份，或直接保存覆盖原文件（原文件会备份为 .bak）。", { error: translateServerError(currentFile.error) })}
              </div>
            )}
            {renderFieldGroup("sec-tools", "工具", TOOL_FIELDS)}
            {renderFieldGroup("sec-session", "会话", SESSION_FIELDS)}
            <div className="set-group">
              {renderGroupHead("sec-advanced", "高级设置", advOpen, "以下配置写入 settings.json，按用户级 / 项目级保存后生效。")}
              {advOpen && (
                <>
                  {GENERAL_ADVANCED_GROUPS.map((group) => (
                    <div key={group.key} className="set-subgroup">
                      <div className="set-group-title">{tr(group.title)}</div>
                      <div className="set-fields">{group.fields.map(renderField)}</div>
                    </div>
                  ))}
                </>
              )}
            </div>
          </>
        ) : (
          <div className="set-empty">{tr("配置加载失败")}</div>
        )}
        {renderShortcuts()}
        {/* 版本与更新放在常规页最底部，且只在桌面 app 端显示；默认折叠，折叠时在标题右侧显示版本号 */}
        {desktop && (
          <div className="set-group">
            {renderGroupHead(
              "sec-version",
              "版本与更新",
              advancedOpen["sec-version"] ?? false,
              undefined,
              (advancedOpen["sec-version"] ?? false) ? undefined : <VersionSummary />,
            )}
            {(advancedOpen["sec-version"] ?? false) && (
              <div className="set-version-block">
                <VersionStatus checkSignal={versionCheckTick} listenShellCheck={false} />
                <button
                  type="button"
                  className="set-mini-btn"
                  onClick={() => setVersionCheckTick((v) => v + 1)}
                >
                  {tr("检查更新")}
                </button>
              </div>
            )}
          </div>
        )}
      </>
    );
  }

  function renderDiffRows(rows: ChangeRow[]) {
    if (rows.length === 0) {
      return <div className="set-diff-empty">{tr("字段值没有变化（与当前文件一致）。")}</div>;
    }
    return (
      <div className="set-diff-list">
        {rows.map((row) => (
          <div key={row.path} className="set-diff-row" title={row.path}>
            <span className="set-diff-label">{row.label}</span>
            <span className="set-diff-before">{row.before}</span>
            <ArrowRightIcon size={12} className="set-diff-arrow" />
            <span className="set-diff-after">{row.after}</span>
          </div>
        ))}
      </div>
    );
  }

  function renderRestorePanel() {
    if (!restoreCandidate) return null;
    const time = restoreCandidate.backupMtime
      ? new Date(restoreCandidate.backupMtime).toLocaleString()
      : tr("时间未知");
    return (
      <div className="set-panel">
        <div className="set-panel-head">
          <span className="set-panel-title">
            {tr("恢复 .bak 备份（{time}）将覆盖当前配置 · {n} 项变化", { time, n: restoreCandidate.changes.length })}
          </span>
          <span className="set-panel-actions">
            <button type="button" className="set-mini-btn" onClick={() => setRestoreCandidate(null)}>
              {tr("取消")}
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={saving}
              onClick={() => void confirmRestoreBackup()}
            >
              {saving ? tr("恢复中…") : tr("确认恢复")}
            </button>
          </span>
        </div>
        {renderDiffRows(restoreCandidate.changes)}
      </div>
    );
  }

  function renderRestart() {
    if (!restartInfo) return null;
    if (restartPhase === "done") {
      return (
        <div className="set-restart">
          <span className="set-restart-text">{restartMsg || tr("已重启 RPC host")}</span>
        </div>
      );
    }
    const affected = restartTargetHosts();
    const projectActive =
      restartInfo.scope === "project" &&
      Boolean(activeSession && activeSession.cwd === restartInfo.cwd);
    const count = Math.max(affected.length, projectActive ? 1 : 0);
    if (count === 0) {
      return (
        <div className="set-restart">
          <span className="set-restart-text">
            {restartInfo.scope === "user"
              ? tr("用户级配置已写入；当前没有运行中的 RPC host，新会话 / 新进程会自动读取新配置。")
              : tr("项目级配置已写入；当前没有运行中的 RPC host，新会话会自动读取新配置。")}
          </span>
        </div>
      );
    }
    return (
      <div className="set-restart">
        <span className="set-restart-text">
          {tr("{scope}；还有 {count} 个 RPC host 在使用旧配置，重启后生效。", {
            scope: restartInfo.scope === "user" ? tr("用户级配置对所有项目生效") : tr("项目级配置仅影响当前项目"),
            count,
          })}
        </span>
        <button
          type="button"
          className="btn"
          disabled={restartPhase === "restarting"}
          onClick={() => void handleRestart()}
        >
          {restartPhase === "restarting" && tr("重启中…")}
          {restartPhase === "arming" && tr("再次点击确认重启（会中断当前输出）")}
          {restartPhase !== "restarting" && restartPhase !== "arming" &&
            (restartInfo.scope === "user" ? tr("重启全部 RPC host") : tr("重启当前项目 RPC"))}
        </button>
      </div>
    );
  }

  let body: ReactNode;
  let bodyPlaceholder = false;
  if (tab === "general") body = renderGeneralTab();
  else if (isModelLibTab) {
    body = (
      <div className="mg-model-lib-page">
        <div className="mg-lib-section models-config-host">
          <ModelsConfig
            embedded
            cwd={cwd}
            onClose={() => void requestClose()}
            onDirtyChange={handleModelsDirty}
            onSavedConfig={handleModelsSaved}
          />
        </div>
      </div>
    );
  } else if (isRemoteTab) {
    body = <RemoteSettings initialSessionFile={activeSession?.file ?? null} />;
  } else if (isManageTabKey(tab)) {
    if (manageLoading && !manageData) {
      bodyPlaceholder = true;
      body = <div className="set-empty">{tr("正在读取模型、子代理、MCP、技能与插件…")}</div>;
    } else if (manageData === null) {
      bodyPlaceholder = true;
      body = <div className="set-empty">{tr("加载失败")}</div>;
    } else {
      body = (
        <ManagePanels
          tab={tab}
          cwd={cwd}
          data={manageData}
          onNotify={manageNotify}
          onError={manageReportError}
          onReload={reloadManage}
          onDirtyChange={handleManageDirty}
        />
      );
    }
  } else {
    bodyPlaceholder = true;
    body = <div className="set-empty">{tr("配置加载失败")}</div>;
  }

  return (
    <div
      className={`set-backdrop${page ? " set-page" : ""}`}
      style={{ "--set-sidebar": `${sidebarOffset}px` } as CSSProperties}
    >
      {!page && (
        <button
          type="button"
          className="set-backdrop-hit"
          aria-label={tr("关闭设置")}
          onClick={requestClose}
        />
      )}
      <div
        className="set-dialog"
        role={page ? "region" : "dialog"}
        aria-modal={page ? undefined : "true"}
        aria-label={tr("设置")}
      >
        <div className="set-head">
          {page && (
            <button
              type="button"
              className="icon-btn set-back"
              onClick={requestClose}
              aria-label={tr("返回")}
              title={tr("返回")}
            >
              <ChevronLeftIcon size={20} />
            </button>
          )}
          <span className="set-title">{tr("设置")}</span>
          <nav className="set-tabs" aria-label={tr("设置导航")}>
            {NAV_ITEMS.map((item) => {
              const ItemIcon = item.icon;
              return (
                <button
                  key={item.key}
                  type="button"
                  className={`set-tab ${tab === item.key ? "on" : ""}`}
                  aria-current={tab === item.key ? "page" : undefined}
                  onClick={() => switchTab(item.key)}
                >
                  <ItemIcon size={14} />
                  <span>{tr(item.label)}</span>
                  {manageDirty[item.key] && <span className="set-dirty-dot" title={tr("有未保存的修改")} />}
                </button>
              );
            })}
          </nav>
          <span className="set-head-spacer" />
          <button
            type="button"
            className="icon-btn set-close"
            onClick={requestClose}
            aria-label={tr("关闭设置")}
            title={tr("关闭 (Esc)")}
          >
            <CloseIcon />
          </button>
        </div>

          <div className="set-main">
            <div
              className={`set-body ${isManageTab ? "set-body-plain" : "set-body-page"} ${
                bodyPlaceholder ? "set-body-placeholder" : ""
              }`}
            >
              <ConfigDetailNavigationContext.Provider value={detailNav}>
                {body}
              </ConfigDetailNavigationContext.Provider>
            </div>

            {isConfigTab && renderRestorePanel()}
            {isConfigTab && !restoreCandidate && renderRestart()}

            <div className="set-feedback">
          {error && (
            <div className="set-error" role="alert">
              <AlertIcon size={14} />
              <span>{error}</span>
              {isConfigTab && error.includes("重新加载") && (
                <button
                  type="button"
                  className="set-mini-btn"
                  onClick={() => {
                    if (dirty) {
                      void askConfirm(tr("重新加载会丢弃未保存的修改，继续？"), { danger: true }).then((ok) => {
                        if (ok) void loadConfig(scope);
                      });
                      return;
                    }
                    void loadConfig(scope);
                  }}
                >
                  {tr("重新加载")}
                </button>
              )}
            </div>
          )}
          {status && !error && <div className="set-status" role="status"><CheckIcon size={14} />{status}</div>}
        </div>

        {!isModelLibTab && !isRemoteTab && (
        <div className="set-foot">
          {isManageTab && !isModelLibTab && (
            <>
              {manageReloadHint && (
                <div className="set-restart-inline">
                  <span>{tr("配置已保存，新会话会直接生效。")}</span>
                  <button
                    type="button"
                    className="btn"
                    disabled={restartAllBusy || !cwd}
                    title={cwd ? tr("只重启当前项目的 RPC host，加载刚保存的配置（历史记录不丢失）") : tr("需要先打开一个项目会话")}
                    onClick={() => void applyProjectRestart()}
                  >
                    {restartAllBusy ? tr("重启中…") : tr("应用到当前会话")}
                  </button>
                </div>
              )}
              <span className="set-foot-spacer" />
              <button type="button" className="btn" onClick={requestClose}>
                {tr("关闭")}
              </button>
            </>
          )}
          {isConfigTab && (
            <>
              <span className="set-foot-spacer" />
              <button type="button" className="btn" onClick={requestClose}>
                {tr("取消")}
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={
                  loading ||
                  saving ||
                  !data ||
                  !dirty ||
                  Boolean(restoreCandidate) ||
                  (scope === "project" && !data.project)
                }
                onClick={prepareSave}
              >
                {saving ? tr("保存中…") : tr("保存")}
              </button>
            </>
          )}
        </div>
        )}
      </div>
    </div>
    </div>
  );
}

interface NumberSettingProps {
  label: string;
  hint: string;
  min: number;
  max: number;
  step: number;
  value: number;
  defaultValue: number;
  /** 放在字号步进器前面的附加控件（如自定义字体输入框） */
  prefix?: ReactNode;
  /** 外层行附加类名（用于合并行的布局宽度） */
  className?: string;
  /** 步进、键入或重置后提交，持久化并更新全局状态 */
  onCommit: (value: number) => void;
}

/** 设置面板里的常用字体预设（实际可用字体取决于本机安装） */
const UI_FONT_PRESETS = [
  "PingFang SC",
  "Hiragino Sans GB",
  "Heiti SC",
  "Songti SC",
  "Kaiti SC",
  "Microsoft YaHei",
  "Microsoft JhengHei",
  "SimSun",
  "SimHei",
  "KaiTi",
  "FangSong",
  "Noto Sans SC",
  "Noto Serif SC",
  "Source Han Sans SC",
  "Source Han Serif SC",
  "LXGW WenKai",
  "Sarasa Gothic SC",
  "WenQuanYi Micro Hei",
  "Inter",
  "Helvetica Neue",
  "Arial",
  "Segoe UI",
  "Roboto",
  "Open Sans",
  "Georgia",
  "Times New Roman",
];
const CHAT_FONT_PRESETS = Array.from(
  new Set([...UI_FONT_PRESETS, "Noto Serif SC", "Source Han Serif SC"]),
);
const MONO_FONT_PRESETS = [
  "JetBrains Mono",
  "Fira Code",
  "Cascadia Code",
  "SF Mono",
  "Menlo",
  "Monaco",
  "Consolas",
  "Source Code Pro",
  "IBM Plex Mono",
  "Roboto Mono",
  "Ubuntu Mono",
  "Hack",
  "Inconsolata",
  "DejaVu Sans Mono",
  "Liberation Mono",
  "Courier New",
  "Noto Sans Mono CJK SC",
  "Sarasa Mono SC",
  "LXGW WenKai Mono",
];

interface LocalFontData {
  family?: string;
}

let localFontFamilies: string[] | null = null;
let localFontRequest: Promise<string[]> | null = null;

/** 读取本机已安装字体（Chrome/Edge 的 Local Font Access API）；不支持或被拒绝时回退到常用预设 */
function loadLocalFontFamilies(): Promise<string[]> {
  if (localFontFamilies) return Promise.resolve(localFontFamilies);
  if (localFontRequest) return localFontRequest;
  const query = (window as unknown as { queryLocalFonts?: () => Promise<LocalFontData[]> }).queryLocalFonts;
  if (typeof query !== "function") {
    localFontFamilies = [];
    return Promise.resolve([]);
  }
  localFontRequest = query()
    .then((fonts) => {
      const set = new Set<string>();
      for (const font of fonts) {
        const family = typeof font?.family === "string" ? font.family.trim() : "";
        if (family) set.add(family);
      }
      localFontFamilies = [...set].sort((a, b) => a.localeCompare(b));
      return localFontFamilies;
    })
    .catch(() => {
      localFontFamilies = [];
      return [];
    });
  return localFontRequest;
}

interface FontFamilyInputProps {
  label: string;
  placeholder: string;
  presets: readonly string[];
  /** 列表预览时字体缺失的回退令牌类型 */
  fallback?: "sans" | "mono";
  value: string;
  onCommit: (value: string) => void;
}

/** 生成用于字体列表预览的 font-family 值：以该字体名渲染，并带对应类型的回退令牌 */
function fontPreviewFamily(name: string, fallback: "sans" | "mono"): string {
  const escaped = name.replace(/["\\]/g, "\\$&");
  return `"${escaped}", var(--font-${fallback})`;
}

interface FontPickerPos {
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
}

/** 自定义字体族选择器（内嵌在字号行前面）：可输入字体列表，也可从本机字体/常用字体下拉选择 */
function FontFamilyInput({ label, placeholder, presets, fallback = "sans", value, onCommit }: FontFamilyInputProps) {
  const tr = useT();
  // 输入框保留原始文本，避免键入逗号等中间态时被规范化结果吞掉；对外始终提交规范化后的字体列表
  const [text, setText] = useState(value);
  const lastCommittedRef = useRef(value);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<FontPickerPos | null>(null);
  // 输入框即搜索框：键入时取最后一段字体名作为过滤词
  const [query, setQuery] = useState("");
  const [localFonts, setLocalFonts] = useState<string[]>(() => localFontFamilies ?? []);
  const [loadingLocal, setLoadingLocal] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (value === lastCommittedRef.current) return;
    lastCommittedRef.current = value;
    setText(value);
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (wrapRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && popRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  function showPopup(resetQuery = true) {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(Math.max(rect.width, 220), 420);
    const left = Math.min(Math.max(rect.left, 8), Math.max(8, window.innerWidth - width - 8));
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const placeBelow = below >= 220 || below >= above;
    const space = placeBelow ? below : above;
    setPos({
      left,
      width,
      maxHeight: Math.max(140, Math.min(320, space)),
      ...(placeBelow ? { top: rect.bottom + 4 } : { bottom: window.innerHeight - rect.top + 4 }),
    });
    if (resetQuery) setQuery("");
    setOpen(true);
    if (localFontFamilies) {
      setLocalFonts(localFontFamilies);
    } else if (!loadingLocal) {
      setLoadingLocal(true);
      void loadLocalFontFamilies().then((list) => {
        setLocalFonts(list);
        setLoadingLocal(false);
      });
    }
  }

  function pick(name: string) {
    // 输入多个字体（逗号分隔）时替换最后一段，保留前面的字体
    const parts = text.split(",");
    let next: string;
    if (parts.length > 1) {
      parts[parts.length - 1] = ` ${name}`;
      next = sanitizeFontFamily(parts.join(","));
    } else {
      next = name;
    }
    setText(next);
    lastCommittedRef.current = next;
    onCommit(next);
    setQuery("");
    setOpen(false);
  }

  function pickDefault() {
    setText("");
    lastCommittedRef.current = "";
    onCommit("");
    setQuery("");
    setOpen(false);
  }

  const kw = query.trim().toLowerCase();
  const localList = kw ? localFonts.filter((f) => f.toLowerCase().includes(kw)) : localFonts;
  const presetSource = presets.filter((f) => !localFonts.includes(f));
  const presetList = kw ? presetSource.filter((f) => f.toLowerCase().includes(kw)) : presetSource;
  // CSS font-family 列表以第一段为首选字体，因此当前生效字体取第一段
  const activeName = (text.split(",")[0] ?? "").trim();
  const isDefault = text.trim() === "";
  const popStyle: CSSProperties | undefined = pos
    ? {
        position: "fixed",
        left: pos.left,
        top: pos.top,
        bottom: pos.bottom,
        width: pos.width,
        maxHeight: pos.maxHeight,
        zIndex: 320,
      }
    : undefined;

  return (
    <div className="font-picker" ref={wrapRef}>
      <input
        className="font-picker-input"
        value={text}
        placeholder={placeholder}
        aria-label={tr(label)}
        spellCheck={false}
        autoComplete="off"
        onFocus={() => {
          if (!open) showPopup();
        }}
        onChange={(e) => {
          const raw = e.target.value;
          setText(raw);
          const lastPart = (raw.split(",").pop() ?? "").trim();
          setQuery(lastPart);
          if (!open) showPopup(false);
          const next = sanitizeFontFamily(raw);
          lastCommittedRef.current = next;
          onCommit(next);
        }}
        onBlur={() => setText(sanitizeFontFamily(text))}
      />
      {text.trim() !== "" && (
        <button
          type="button"
          className="font-picker-clear"
          aria-label={tr("恢复默认字体")}
          title={tr("恢复默认字体")}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setText("");
            lastCommittedRef.current = "";
            onCommit("");
            setQuery("");
            setOpen(false);
          }}
        >
          <CloseIcon size={11} />
        </button>
      )}
      <button
        type="button"
        className="font-picker-toggle"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={tr("选择字体")}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => (open ? setOpen(false) : showPopup())}
      >
        <ChevronDownIcon />
      </button>
      {open &&
        pos &&
        createPortal(
          <div ref={popRef} className="set-select-pop font-picker-pop" role="listbox" aria-label={tr(label)} style={popStyle}>
            {!kw && (
              <button
                type="button"
                role="option"
                aria-selected={isDefault}
                className={`model-item ${isDefault ? "on" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pickDefault()}
              >
                <span className="model-name">{tr("默认字体")}</span>
                {isDefault && (
                  <span className="model-check">
                    <CheckIcon size={12} />
                  </span>
                )}
              </button>
            )}
            {loadingLocal && <div className="model-empty">{tr("正在读取本机字体…")}</div>}
            {localList.length > 0 && (
              <>
                <div className="set-select-group">{tr("本机字体")}</div>
                {localList.map((name) => (
                  <button
                    key={`local:${name}`}
                    type="button"
                    role="option"
                    aria-selected={activeName === name}
                    className={`model-item ${activeName === name ? "on" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(name)}
                  >
                    <span className="model-name" style={{ fontFamily: fontPreviewFamily(name, fallback) }}>
                      {name}
                    </span>
                    {activeName === name && (
                      <span className="model-check">
                        <CheckIcon size={12} />
                      </span>
                    )}
                  </button>
                ))}
              </>
            )}
            {presetList.length > 0 && (
              <>
                <div className="set-select-group">{tr("常用字体")}</div>
                {presetList.map((name) => (
                  <button
                    key={`preset:${name}`}
                    type="button"
                    role="option"
                    aria-selected={activeName === name}
                    className={`model-item ${activeName === name ? "on" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(name)}
                  >
                    <span className="model-name" style={{ fontFamily: fontPreviewFamily(name, fallback) }}>
                      {name}
                    </span>
                    {activeName === name && (
                      <span className="model-check">
                        <CheckIcon size={12} />
                      </span>
                    )}
                  </button>
                ))}
              </>
            )}
            {!loadingLocal && localList.length === 0 && presetList.length === 0 && (
              <div className="model-empty">{tr("没有匹配项")}</div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

/** 数字步进设置项：− [数字] px + 与重置，替代滑块 */
function NumberSetting({
  label,
  hint,
  min,
  max,
  step,
  value,
  defaultValue,
  prefix,
  className,
  onCommit,
}: NumberSettingProps) {
  const tr = useT();
  // 输入框文本单独保存，允许键入中间态（如清空后重新输入），失焦或回车时再提交
  const [text, setText] = useState(String(value));
  const committedRef = useRef(value);
  const skipBlurCommitRef = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  useEffect(() => {
    committedRef.current = value;
    setText(String(value));
  }, [value]);

  function clampToRange(next: number): number {
    const clamped = Math.min(max, Math.max(min, next));
    return Math.round(clamped / step) * step;
  }

  function commit(next: number) {
    const clamped = clampToRange(next);
    committedRef.current = clamped;
    setText(String(clamped));
    if (clamped !== valueRef.current) onCommitRef.current(clamped);
  }

  function commitText() {
    const parsed = Number(text);
    if (text.trim() === "" || !Number.isFinite(parsed)) {
      setText(String(committedRef.current));
      return;
    }
    commit(parsed);
  }

  function stepBy(delta: number) {
    commit(committedRef.current + delta);
  }

  return (
    <div className={`set-field${className ? ` ${className}` : ""}`}>
      <div className="set-field-head">
        <span className="set-field-label">{tr(label)}</span>
        <HintDot text={tr(hint)} />
      </div>
      <div className="set-field-control set-stepper-control">
        {prefix}
        <button
          type="button"
          className="set-step-btn"
          disabled={value <= min}
          aria-label={`${tr("减小")} ${tr(label)}`}
          onClick={() => stepBy(-step)}
        >
          −
        </button>
        <input
          type="number"
          className="set-step-input"
          inputMode="numeric"
          min={min}
          max={max}
          step={step}
          value={text}
          aria-label={tr(label)}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            if (skipBlurCommitRef.current) {
              skipBlurCommitRef.current = false;
              return;
            }
            commitText();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitText();
            } else if (e.key === "Escape") {
              e.preventDefault();
              skipBlurCommitRef.current = true;
              setText(String(committedRef.current));
              e.currentTarget.blur();
            }
          }}
        />
        <span className="set-step-unit">px</span>
        <button
          type="button"
          className="set-step-btn"
          disabled={value >= max}
          aria-label={`${tr("增大")} ${tr(label)}`}
          onClick={() => stepBy(step)}
        >
          +
        </button>
        <button
          type="button"
          className="set-mini-btn set-step-reset"
          disabled={value === defaultValue}
          onClick={() => commit(defaultValue)}
        >
          {tr("重置")}
        </button>
      </div>
    </div>
  );
}

// 悬停 / 点击 / 聚焦立即显示的说明气泡；portal 到 body 避免被弹窗滚动容器裁切，替代原生 title
function HintDot({ text }: { text: string }) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const isOpen = pos !== null;

  function show() {
    if (!text) return;
    const el = btnRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const estHeight = Math.min(240, Math.ceil(text.length / 26) * 18 + 18);
    const above = rect.top > estHeight + 20;
    const maxWidth = 320;
    const left = Math.min(Math.max(12, rect.left - 12), window.innerWidth - maxWidth - 12);
    setPos(
      above
        ? { left, bottom: window.innerHeight - rect.top + 8 }
        : { left, top: rect.bottom + 8 },
    );
  }

  useEffect(() => {
    if (!isOpen) return;
    const hide = () => setPos(null);
    // 手机端点击空白处 / 其他控件时关闭气泡（触摸不会让按钮 blur）
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && btnRef.current?.contains(target)) return;
      setPos(null);
    };
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [isOpen]);

  if (!text) return null;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="set-hint-dot"
        aria-label={text}
        onMouseEnter={show}
        onMouseLeave={() => setPos(null)}
        onFocus={show}
        onBlur={() => setPos(null)}
        onClick={(e) => {
          e.stopPropagation();
          show();
        }}
      >
        ?
      </button>
      {pos &&
        createPortal(
          <div
            className="set-hint-pop"
            role="tooltip"
            style={{ left: pos.left, ...(pos.top !== undefined ? { top: pos.top } : { bottom: pos.bottom }) }}
          >
            {text}
          </div>,
          document.body,
        )}
    </>
  );
}

