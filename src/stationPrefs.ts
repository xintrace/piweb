export type ResolvedTheme = "light" | "dark" | "paper" | "sepia" | "sage" | "mist" | "dim";
export type ThemePreference = "auto" | ResolvedTheme;
export type ThemeScheme = "light" | "dark";
/** 任务完成提示音：总是播放 / 仅切到后台时播放 / 不播放 */
export type DoneSoundMode = "always" | "background" | "off";

export function readDoneSoundMode(value: unknown): DoneSoundMode {
  return value === "always" || value === "background" || value === "off" ? value : "always";
}

/** 侧边栏会话视图：按项目分组 / 全部合并为一个列表 */
export type SessionListView = "project" | "merged";

export function readSessionListView(value: unknown): SessionListView {
  return value === "merged" ? "merged" : "project";
}

export function loadSessionListView(): SessionListView {
  return readSessionListView(readPref(STATION_KEYS.sessionView));
}

/** 侧边栏置顶项目：保存项目的 cwd（或 file）键，置顶项目始终排在非置顶项目之前 */
export function readPinnedProjects(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item && !out.includes(item)) out.push(item);
  }
  return out;
}

export function loadPinnedProjects(): string[] {
  const raw = readPref(STATION_KEYS.pinnedProjects);
  if (!raw) return [];
  try {
    return readPinnedProjects(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function savePinnedProjects(list: string[]): void {
  const clean = readPinnedProjects(list);
  writePref(STATION_KEYS.pinnedProjects, clean.length > 0 ? JSON.stringify(clean) : null);
}

/** 按置顶状态与自定义顺序排序项目键：置顶优先，组内按 order 顺序，未排过的保持原相对顺序 */
export function sortProjectKeys(keys: string[], order: string[], pinned: string[]): string[] {
  const pinnedSet = new Set(pinned);
  const idx = new Map(order.map((k, i) => [k, i]));
  return [...keys].sort((a, b) => {
    const pa = pinnedSet.has(a) ? 0 : 1;
    const pb = pinnedSet.has(b) ? 0 : 1;
    if (pa !== pb) return pa - pb;
    const ia = idx.get(a);
    const ib = idx.get(b);
    if (ia !== undefined && ib !== undefined) return ia - ib;
    if (ia !== undefined) return -1;
    if (ib !== undefined) return 1;
    return 0;
  });
}

export interface ThemeMeta {
  id: ThemePreference;
  label: string;
  /** 主题卡片副标题（护眼特点） */
  sub: string;
  scheme: ThemeScheme | "auto";
  bg: string;
  panel: string;
  text: string;
  accent: string;
}

export const THEME_META: readonly ThemeMeta[] = [
  { id: "auto", label: "跟随系统", sub: "自动切换浅色或深色", scheme: "auto", bg: "#fafafa", panel: "#212226", text: "#1f2328", accent: "#2563eb" },
  { id: "light", label: "浅色", sub: "默认清爽浅灰白", scheme: "light", bg: "#fafafa", panel: "#ffffff", text: "#1f2328", accent: "#2563eb" },
  { id: "paper", label: "暖纸白", sub: "柔和米白纸感，温润不刺眼", scheme: "light", bg: "#f4f2ec", panel: "#fbfaf6", text: "#353330", accent: "#215ea6" },
  { id: "sepia", label: "羊皮纸", sub: "暖米黄低蓝光，久看温和", scheme: "light", bg: "#f3ede0", panel: "#faf6ee", text: "#3b342a", accent: "#1d5fa8" },
  { id: "sage", label: "豆沙绿", sub: "经典低饱和护眼绿", scheme: "light", bg: "#dfeadf", panel: "#ecf3eb", text: "#28392c", accent: "#267336" },
  { id: "mist", label: "雾蓝灰", sub: "柔和冷灰蓝，清淡不刺眼", scheme: "light", bg: "#e6ecf2", panel: "#f1f5f9", text: "#2c3947", accent: "#235fa8" },
  { id: "dark", label: "深色", sub: "默认深灰暗夜", scheme: "dark", bg: "#1a1b1e", panel: "#212226", text: "#e6e8ec", accent: "#7cb0ff" },
  { id: "dim", label: "柔夜暖灰", sub: "暖炭灰低对比暗色，夜间柔和", scheme: "dark", bg: "#262523", panel: "#2f2e2b", text: "#d8d1c5", accent: "#8ab4e8" },
];

export const THEME_CHANGE_EVENT = "pi-station:theme-changed";
/** 自定义字体变更事件：终端等非 CSS 渲染区域据此重新读取字体族 */
export const FONT_CHANGE_EVENT = "pi-station:fonts-changed";
export const FONT_SIZE_MIN = 12;
export const FONT_SIZE_MAX = 20;
export const FONT_SIZE_DEFAULT = 14;
/** 自定义字体族的最大长度（CSS font-family 列表） */
export const FONT_FAMILY_MAX_LENGTH = 200;
/** 界面整体字号（除聊天正文与终端外的界面文字按此值相对 14px 等比缩放） */
export const UI_FONT_SIZE_MIN = 12;
export const UI_FONT_SIZE_MAX = 18;
export const UI_FONT_SIZE_DEFAULT = 14;
/** 终端字号（xterm 独立渲染，不走 CSS 缩放） */
export const TERMINAL_FONT_SIZE_MIN = 10;
export const TERMINAL_FONT_SIZE_MAX = 20;
export const TERMINAL_FONT_SIZE_DEFAULT = 12;
export const CHAT_WIDTH_MIN = 720;
export const CHAT_WIDTH_MAX = 1440;
export const CHAT_WIDTH_DEFAULT = 1040;

/**
 * 规范化用户输入的自定义字体族（CSS font-family 列表）：
 * 去除可能破坏样式声明的字符，合并空白与重复逗号；空字符串表示使用默认字体栈。
 */
export function sanitizeFontFamily(value: unknown): string {
  if (typeof value !== "string") return "";
  const parts = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[;{}<>\\/!]/g, " ")
    .replace(/，/g, ",")
    .split(",")
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return parts.join(", ").slice(0, FONT_FAMILY_MAX_LENGTH).replace(/[,\s]+$/, "");
}

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === "string" && THEME_META.some((t) => t.id === value);
}

export function readThemePreference(value: unknown): ThemePreference {
  return isThemePreference(value) ? value : "auto";
}

export function resolveTheme(pref: ThemePreference, prefersDark = false): ResolvedTheme {
  if (pref !== "auto" && isThemePreference(pref)) return pref;
  return prefersDark ? "dark" : "light";
}

/** 主题所属深浅色系：决定 colorScheme、暗色代码高亮与终端配色 */
export function themeScheme(theme: ResolvedTheme): ThemeScheme {
  return theme === "dark" || theme === "dim" ? "dark" : "light";
}

export function themeMeta(theme: ThemePreference): ThemeMeta {
  return THEME_META.find((t) => t.id === theme) ?? THEME_META[0];
}

/** 界面偏好：全部保存在当前浏览器 localStorage，不修改 pi 配置。 */
export interface StationPrefsPatch {
  sbWidth?: number;
  defaultCwd?: string;
  savedDirs?: string[];
  codeWrap?: boolean;
  autoCollapse?: boolean;
  /** 输入框历史/记忆灰字续写开关（默认开） */
  inputGhost?: boolean;
  theme?: ThemePreference;
  uiFontFamily?: string;
  monoFontFamily?: string;
  chatFontFamily?: string;
  uiFontSize?: number;
  fontSize?: number;
  terminalFontSize?: number;
  chatWidth?: number;
  doneSound?: DoneSoundMode;
  sessionView?: SessionListView;
}

export const STATION_KEYS = {
  sbWidth: "pi-station:sb-width",
  sbCollapsed: "pi-station:sb-collapsed",
  codeWrap: "pi-station:code-wrap",
  autoCollapse: "pi-station:auto-collapse",
  inputGhost: "pi-station:input-ghost",
  defaultCwd: "pi-station:default-cwd",
  savedDirs: "pi-station:saved-dirs",
  collapsedProjects: "pi-station:collapsed-projects",
  removedProjects: "pi-station:removed-projects",
  projectOrder: "pi-station:project-order",
  pinnedProjects: "pi-station:pinned-projects",
  sessionView: "pi-station:session-view",
  panelWidth: "pi-station:panel-width",
  lang: "pi-station:lang",
  queueMode: "pi-station:queue-mode",
  railLocked: "pi-station:rail-locked",
  inputDrafts: "pi-station:input-drafts",
  parkedDraftPrefix: "pi-station:parked-draft:",
  newSessionDefaults: "pi-station:new-session-defaults",
  theme: "pi-station:theme",
  uiFontFamily: "pi-station:ui-font-family",
  monoFontFamily: "pi-station:mono-font-family",
  chatFontFamily: "pi-station:chat-font-family",
  uiFontSize: "pi-station:ui-font-size",
  fontSize: "pi-station:font-size",
  terminalFontSize: "pi-station:terminal-font-size",
  chatWidth: "pi-station:chat-width",
  doneSound: "pi-station:done-sound",
} as const;

const MAX_DRAFT_KEYS = 50;
const MAX_DRAFT_CHARS = 20000;

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((v) => typeof v === "string")
  );
}

/** 裁剪草稿映射：丢弃超长草稿，最多保留最后 maxKeys 个非空键（纯函数便于测试） */
export function pruneDraftMap(
  input: Record<string, string>,
  maxKeys = MAX_DRAFT_KEYS,
  maxChars = MAX_DRAFT_CHARS,
): Record<string, string> {
  const entries = Object.entries(input).filter(
    ([k, v]) => k && typeof v === "string" && v.trim() && v.length <= maxChars,
  );
  return Object.fromEntries(entries.slice(-maxKeys));
}

export function loadInputDrafts(): Record<string, string> {
  const raw = readJsonPref<Record<string, string>>(STATION_KEYS.inputDrafts, {}, isStringRecord);
  return pruneDraftMap(raw);
}

export function saveInputDrafts(map: Record<string, string>): void {
  const pruned = pruneDraftMap(map);
  writePref(STATION_KEYS.inputDrafts, Object.keys(pruned).length > 0 ? JSON.stringify(pruned) : null);
}

export function readParkedDraft(cwd: string): string {
  const raw = readPref(STATION_KEYS.parkedDraftPrefix + cwd);
  return raw && raw.length <= MAX_DRAFT_CHARS ? raw : "";
}

export function writeParkedDraft(cwd: string, text: string): void {
  writePref(
    STATION_KEYS.parkedDraftPrefix + cwd,
    text.trim() && text.length <= MAX_DRAFT_CHARS ? text : null,
  );
}

/** 运行中发送消息的排队方式：steer=下一轮前插入；followUp=等本轮结束后执行 */
export type QueueMode = "steer" | "followUp";

export const SB_MIN_WIDTH = 180;
export const SB_MAX_WIDTH = 560;
export const SB_DEFAULT_WIDTH = 224;

export function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePref(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // 本地存储不可用（隐私模式等）时忽略
  }
}

export function readJsonPref<T>(key: string, fallback: T, validate: (value: unknown) => value is T): T {
  const raw = readPref(key);
  if (!raw) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    return validate(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function clampSidebarWidth(value: number): number {
  const n = Number.isFinite(value) ? value : SB_DEFAULT_WIDTH;
  return Math.min(SB_MAX_WIDTH, Math.max(SB_MIN_WIDTH, Math.round(n)));
}

export function loadSidebarWidth(): number {
  const raw = readPref(STATION_KEYS.sbWidth);
  if (raw === null) return SB_DEFAULT_WIDTH;
  const n = Number(raw);
  return Number.isFinite(n) && n >= SB_MIN_WIDTH && n <= SB_MAX_WIDTH ? n : SB_DEFAULT_WIDTH;
}

export function loadSidebarCollapsed(): boolean {
  return readPref(STATION_KEYS.sbCollapsed) === "1";
}

export function loadCodeWrap(): boolean {
  return readPref(STATION_KEYS.codeWrap) === "1";
}

/** 是否自动折叠思考过程与 bash 工具卡（运行中与已结束的对话都折叠） */
export function loadAutoCollapse(): boolean {
  return readPref(STATION_KEYS.autoCollapse) === "1";
}

export function clampFontSize(value: number): number {
  if (!Number.isFinite(value)) return FONT_SIZE_DEFAULT;
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(value)));
}

export function clampUiFontSize(value: number): number {
  if (!Number.isFinite(value)) return UI_FONT_SIZE_DEFAULT;
  return Math.min(UI_FONT_SIZE_MAX, Math.max(UI_FONT_SIZE_MIN, Math.round(value)));
}

export function clampTerminalFontSize(value: number): number {
  if (!Number.isFinite(value)) return TERMINAL_FONT_SIZE_DEFAULT;
  return Math.min(TERMINAL_FONT_SIZE_MAX, Math.max(TERMINAL_FONT_SIZE_MIN, Math.round(value)));
}

/** 界面字号换算成 CSS --ui-scale 缩放系数（14px 为基准 1） */
export function uiFontScale(value: number): number {
  return clampUiFontSize(value) / UI_FONT_SIZE_DEFAULT;
}

export function clampChatWidth(value: number): number {
  if (!Number.isFinite(value)) return CHAT_WIDTH_DEFAULT;
  return Math.min(CHAT_WIDTH_MAX, Math.max(CHAT_WIDTH_MIN, Math.round(value)));
}

export function loadThemePref(): ThemePreference {
  return readThemePreference(readPref(STATION_KEYS.theme));
}

export function loadUiFontFamily(): string {
  return sanitizeFontFamily(readPref(STATION_KEYS.uiFontFamily));
}

export function loadMonoFontFamily(): string {
  return sanitizeFontFamily(readPref(STATION_KEYS.monoFontFamily));
}

export function loadChatFontFamily(): string {
  return sanitizeFontFamily(readPref(STATION_KEYS.chatFontFamily));
}

export function loadFontSize(): number {
  const raw = readPref(STATION_KEYS.fontSize);
  return raw === null ? FONT_SIZE_DEFAULT : clampFontSize(Number(raw));
}

export function loadUiFontSize(): number {
  const raw = readPref(STATION_KEYS.uiFontSize);
  return raw === null ? UI_FONT_SIZE_DEFAULT : clampUiFontSize(Number(raw));
}

export function loadTerminalFontSize(): number {
  const raw = readPref(STATION_KEYS.terminalFontSize);
  return raw === null ? TERMINAL_FONT_SIZE_DEFAULT : clampTerminalFontSize(Number(raw));
}

export function loadChatWidth(): number {
  const raw = readPref(STATION_KEYS.chatWidth);
  return raw === null ? CHAT_WIDTH_DEFAULT : clampChatWidth(Number(raw));
}

export function loadDoneSound(): DoneSoundMode {
  return readDoneSoundMode(readPref(STATION_KEYS.doneSound));
}

/** 输入框灰字续写：未设置时默认开启，只有显式保存为 "0" 才关闭 */
export function loadInputGhost(): boolean {
  return readPref(STATION_KEYS.inputGhost) !== "0";
}

export function loadQueueMode(): QueueMode {
  return readPref(STATION_KEYS.queueMode) === "followUp" ? "followUp" : "steer";
}

export function loadRailLocked(): boolean {
  return readPref(STATION_KEYS.railLocked) === "1";
}

export function saveRailLocked(locked: boolean): void {
  writePref(STATION_KEYS.railLocked, locked ? "1" : "0");
}

export function saveQueueMode(mode: QueueMode): void {
  writePref(STATION_KEYS.queueMode, mode);
}

export function loadDefaultCwd(): string {
  return readPref(STATION_KEYS.defaultCwd) ?? "";
}

export function loadSavedDirs(): string[] {
  return readJsonPref(
    STATION_KEYS.savedDirs,
    [],
    (v): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string"),
  );
}

export function normalizeSavedDirs(list: string[]): string[] {
  return Array.from(new Set(list.map((d) => d.trim()).filter(Boolean)));
}

/** 上一次新会话由 pi 校准得到的真实默认模型/思考强度（按 cwd 记录） */
export interface NewSessionDefaults {
  cwd: string;
  model: string;
  thinkingLevel: string;
}

interface NewSessionDefaultsEntry {
  model: string;
  thinkingLevel: string;
}

/** 最多保留的目录条目数，超出时丢弃最久未使用的目录 */
const MAX_NEW_SESSION_DEFAULTS = 50;

function isNewSessionDefaults(value: unknown): value is NewSessionDefaults {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Partial<NewSessionDefaults>;
  return typeof v.cwd === "string" && typeof v.model === "string" && typeof v.thinkingLevel === "string";
}

function isDefaultsEntry(value: unknown): value is NewSessionDefaultsEntry {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Partial<NewSessionDefaultsEntry>;
  return typeof v.model === "string" && typeof v.thinkingLevel === "string";
}

/** 读取按 cwd 存储的默认值表；兼容旧的单条 { cwd, model, thinkingLevel } 格式 */
function readDefaultsMap(): Record<string, NewSessionDefaultsEntry> {
  const raw = readPref(STATION_KEYS.newSessionDefaults);
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (isNewSessionDefaults(parsed)) {
    return { [parsed.cwd]: { model: parsed.model, thinkingLevel: parsed.thinkingLevel } };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
  const map: Record<string, NewSessionDefaultsEntry> = {};
  for (const [cwd, entry] of Object.entries(parsed)) {
    if (isDefaultsEntry(entry)) map[cwd] = { model: entry.model, thinkingLevel: entry.thinkingLevel };
  }
  return map;
}

/** 读取该目录上次校准的新会话默认值，用于新会话打开时的即时显示（后台会用真实状态覆盖） */
export function loadNewSessionDefaults(cwd: string): NewSessionDefaults | null {
  if (!cwd) return null;
  const entry = readDefaultsMap()[cwd];
  if (!entry || !entry.model) return null;
  return { cwd, model: entry.model, thinkingLevel: entry.thinkingLevel };
}

export function saveNewSessionDefaults(v: NewSessionDefaults): void {
  if (!v.cwd || !v.model) return;
  const map = readDefaultsMap();
  // 重新插入让最近使用的目录排在最后，超出上限时先淘汰最久未使用的
  delete map[v.cwd];
  map[v.cwd] = { model: v.model, thinkingLevel: v.thinkingLevel };
  const keys = Object.keys(map);
  for (let i = 0; i < keys.length - MAX_NEW_SESSION_DEFAULTS; i += 1) delete map[keys[i]!];
  writePref(STATION_KEYS.newSessionDefaults, JSON.stringify(map));
}
