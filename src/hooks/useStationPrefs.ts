import { useCallback, useEffect, useState } from "react";
import {
  FONT_CHANGE_EVENT,
  clampChatWidth,
  clampFontSize,
  clampSidebarWidth,
  clampTerminalFontSize,
  clampUiFontSize,
  loadAutoCollapse,
  loadChatWidth,
  loadCodeWrap,
  loadDefaultCwd,
  loadDoneSound,
  loadInputGhost,
  loadFontSize,
  loadSavedDirs,
  loadSessionListView,
  loadTerminalFontSize,
  loadChatFontFamily,
  loadMonoFontFamily,
  loadUiFontFamily,
  loadSidebarCollapsed,
  loadSidebarWidth,
  loadThemePref,
  loadUiFontSize,
  normalizeSavedDirs,
  sanitizeFontFamily,
  STATION_KEYS,
  resolveTheme,
  themeMeta,
  themeScheme,
  THEME_CHANGE_EVENT,
  uiFontScale,
  writePref,
  type DoneSoundMode,
  type SessionListView,
  type StationPrefsPatch,
  type ThemePreference,
} from "../stationPrefs";

function applyResolvedTheme(pref: ThemePreference) {
  const darkMedia = window.matchMedia("(prefers-color-scheme: dark)");
  const resolved = resolveTheme(pref, darkMedia.matches);
  const scheme = themeScheme(resolved);
  const bg = themeMeta(resolved).bg;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.scheme = scheme;
  root.classList.toggle("dark", scheme === "dark");
  root.style.colorScheme = scheme;
  root.style.background = bg;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", bg);
  window.dispatchEvent(
    new CustomEvent(THEME_CHANGE_EVENT, { detail: { theme: resolved, scheme } }),
  );
}

/** 把自定义字体族写入 CSS 变量；空字符串时移除覆盖，回退到 styles.css 中的默认字体栈 */
function applyFontFamily(token: string, value: string) {
  const root = document.documentElement;
  if (value) root.style.setProperty(token, value);
  else root.style.removeProperty(token);
}

function notifyFontsChanged() {
  window.dispatchEvent(new CustomEvent(FONT_CHANGE_EVENT));
}

/**
 * piweb 界面偏好状态与持久化：
 * 侧栏宽度/收起、代码块换行、主题、字体族/字号/内容宽度、默认新会话目录、常用目录。
 */
export function useStationPrefs() {
  const [sbWidth, setSbWidthState] = useState<number>(loadSidebarWidth);
  const [sbOpen, setSbOpen] = useState<boolean>(
    () => !loadSidebarCollapsed() && !window.matchMedia("(max-width: 900px)").matches,
  );
  const [codeWrap, setCodeWrap] = useState<boolean>(loadCodeWrap);
  const [autoCollapse, setAutoCollapse] = useState<boolean>(loadAutoCollapse);
  const [savedDirs, setSavedDirs] = useState<string[]>(loadSavedDirs);
  const [defaultCwd, setDefaultCwd] = useState<string>(loadDefaultCwd);
  const [theme, setThemeState] = useState<ThemePreference>(loadThemePref);
  const [uiFontFamily, setUiFontFamilyState] = useState<string>(loadUiFontFamily);
  const [monoFontFamily, setMonoFontFamilyState] = useState<string>(loadMonoFontFamily);
  const [chatFontFamily, setChatFontFamilyState] = useState<string>(loadChatFontFamily);
  const [uiFontSize, setUiFontSizeState] = useState<number>(loadUiFontSize);
  const [fontSize, setFontSizeState] = useState<number>(loadFontSize);
  const [terminalFontSize, setTerminalFontSizeState] = useState<number>(loadTerminalFontSize);
  const [chatWidth, setChatWidthState] = useState<number>(loadChatWidth);
  const [doneSound, setDoneSoundState] = useState<DoneSoundMode>(loadDoneSound);
  const [inputGhost, setInputGhost] = useState<boolean>(loadInputGhost);
  const [sessionView, setSessionView] = useState<SessionListView>(loadSessionListView);

  /** 拖拽时传 { persist: false } 避免每个 pointermove 都写 localStorage，松手后再持久化 */
  const setSbWidth = useCallback(
    (value: number | ((prev: number) => number), options?: { persist?: boolean }) => {
      const persist = options?.persist ?? true;
      setSbWidthState((prev) => {
        const next = clampSidebarWidth(typeof value === "function" ? value(prev) : value);
        if (persist) writePref(STATION_KEYS.sbWidth, String(next));
        return next === prev ? prev : next;
      });
    },
    [],
  );

  useEffect(() => {
    // 手机端抽屉的开关不覆盖桌面端的侧栏偏好，避免移动端访问后桌面也变成收起
    if (window.matchMedia("(max-width: 900px)").matches) return;
    writePref(STATION_KEYS.sbCollapsed, sbOpen ? "0" : "1");
  }, [sbOpen]);

  useEffect(() => {
    writePref(STATION_KEYS.codeWrap, codeWrap ? "1" : "0");
    document.body.classList.toggle("code-wrap", codeWrap);
  }, [codeWrap]);

  useEffect(() => {
    writePref(STATION_KEYS.autoCollapse, autoCollapse ? "1" : "0");
  }, [autoCollapse]);

  useEffect(() => {
    writePref(STATION_KEYS.theme, theme);
    applyResolvedTheme(theme);
    if (theme !== "auto") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyResolvedTheme("auto");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [theme]);

  useEffect(() => {
    writePref(STATION_KEYS.uiFontFamily, uiFontFamily || null);
    applyFontFamily("--font-sans", uiFontFamily);
    notifyFontsChanged();
  }, [uiFontFamily]);

  useEffect(() => {
    writePref(STATION_KEYS.monoFontFamily, monoFontFamily || null);
    applyFontFamily("--font-mono", monoFontFamily);
    notifyFontsChanged();
  }, [monoFontFamily]);

  useEffect(() => {
    writePref(STATION_KEYS.chatFontFamily, chatFontFamily || null);
  }, [chatFontFamily]);

  useEffect(() => {
    writePref(STATION_KEYS.uiFontSize, String(uiFontSize));
    document.documentElement.style.setProperty("--ui-scale", String(uiFontScale(uiFontSize)));
  }, [uiFontSize]);

  useEffect(() => {
    writePref(STATION_KEYS.fontSize, String(fontSize));
    document.documentElement.style.setProperty("--chat-font-size", `${fontSize}px`);
  }, [fontSize]);

  useEffect(() => {
    writePref(STATION_KEYS.terminalFontSize, String(terminalFontSize));
  }, [terminalFontSize]);

  useEffect(() => {
    writePref(STATION_KEYS.chatWidth, String(chatWidth));
    document.documentElement.style.setProperty("--chat-max-width", `${chatWidth}px`);
  }, [chatWidth]);

  useEffect(() => {
    writePref(STATION_KEYS.doneSound, doneSound);
  }, [doneSound]);

  useEffect(() => {
    writePref(STATION_KEYS.inputGhost, inputGhost ? "1" : "0");
  }, [inputGhost]);

  useEffect(() => {
    writePref(STATION_KEYS.sessionView, sessionView);
  }, [sessionView]);

  useEffect(() => {
    writePref(STATION_KEYS.savedDirs, JSON.stringify(savedDirs));
  }, [savedDirs]);

  useEffect(() => {
    writePref(STATION_KEYS.defaultCwd, defaultCwd || null);
  }, [defaultCwd]);

  const applyStationPrefs = useCallback(
    (patch: StationPrefsPatch) => {
      if (patch.sbWidth !== undefined) setSbWidth(patch.sbWidth);
      if (patch.defaultCwd !== undefined) setDefaultCwd(patch.defaultCwd.trim());
      if (patch.savedDirs !== undefined) setSavedDirs(normalizeSavedDirs(patch.savedDirs));
      if (patch.codeWrap !== undefined) setCodeWrap(patch.codeWrap);
      if (patch.autoCollapse !== undefined) setAutoCollapse(patch.autoCollapse);
      if (patch.theme !== undefined) setThemeState(patch.theme);
      if (patch.uiFontFamily !== undefined) setUiFontFamilyState(sanitizeFontFamily(patch.uiFontFamily));
      if (patch.monoFontFamily !== undefined) setMonoFontFamilyState(sanitizeFontFamily(patch.monoFontFamily));
      if (patch.chatFontFamily !== undefined) setChatFontFamilyState(sanitizeFontFamily(patch.chatFontFamily));
      if (patch.uiFontSize !== undefined) setUiFontSizeState(clampUiFontSize(patch.uiFontSize));
      if (patch.fontSize !== undefined) setFontSizeState(clampFontSize(patch.fontSize));
      if (patch.terminalFontSize !== undefined) setTerminalFontSizeState(clampTerminalFontSize(patch.terminalFontSize));
      if (patch.chatWidth !== undefined) setChatWidthState(clampChatWidth(patch.chatWidth));
      if (patch.doneSound !== undefined) setDoneSoundState(patch.doneSound);
      if (patch.inputGhost !== undefined) setInputGhost(patch.inputGhost);
      if (patch.sessionView !== undefined) setSessionView(patch.sessionView);
    },
    [setSbWidth],
  );

  return {
    sbWidth,
    setSbWidth,
    sbOpen,
    setSbOpen,
    codeWrap,
    setCodeWrap,
    autoCollapse,
    setAutoCollapse,
    savedDirs,
    setSavedDirs,
    defaultCwd,
    setDefaultCwd,
    theme,
    uiFontFamily,
    monoFontFamily,
    chatFontFamily,
    uiFontSize,
    fontSize,
    terminalFontSize,
    chatWidth,
    doneSound,
    inputGhost,
    sessionView,
    applyStationPrefs,
  };
}
