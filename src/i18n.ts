import { useCallback, useSyncExternalStore } from "react";
import { STATION_KEYS } from "./stationPrefs";
import { notifyShellLang } from "./desktopShell";
import {
  htmlLang,
  isLangPreference,
  langFromTag,
  translate,
  translateServerErrorFor,
  type Lang,
  type LangPreference,
} from "./i18n-core.ts";

export {
  LANGS,
  htmlLang,
  isLang,
  isLangPreference,
  langFromTag,
  localeTag,
  translate,
  type Lang,
  type LangPreference,
} from "./i18n-core.ts";

const STORAGE_KEY = STATION_KEYS.lang;

function browserLang(): Lang {
  const nav = typeof navigator !== "undefined" ? navigator.language : "zh";
  return langFromTag(nav);
}

function resolvePrefLang(pref: LangPreference): Lang {
  return pref === "system" ? browserLang() : pref;
}

export function readLangPreference(): LangPreference {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLangPreference(saved)) return saved;
  } catch {
    // ignore
  }
  // 未显式选择过时视为跟随系统（保持与原有自动检测一致）
  return "system";
}

function readStoredPref(): LangPreference {
  return readLangPreference();
}

let currentPref: LangPreference = readStoredPref();
let currentLang: Lang = resolvePrefLang(currentPref);
const listeners = new Set<() => void>();

function applyDocumentLang(lang: Lang) {
  if (typeof document !== "undefined") {
    document.documentElement.lang = htmlLang(lang);
  }
  // 同步桌面壳（macOS / Windows 原生菜单与对话框）的界面语言
  notifyShellLang(lang);
}

applyDocumentLang(currentLang);

if (typeof window !== "undefined") {
  const syncSystemLang = () => {
    if (currentPref !== "system") return;
    const next = resolvePrefLang("system");
    if (next !== currentLang) {
      currentLang = next;
      applyDocumentLang(next);
      listeners.forEach((fn) => fn());
    }
  };
  window.addEventListener("languagechange", syncSystemLang);
}

/** 服务端返回的中文错误文案翻译（支持动态后缀） */
export function translateServerError(msg: string): string {
  return translateServerErrorFor(currentLang, msg);
}

export function getLang(): Lang {
  return currentLang;
}

export function setLangPreference(pref: LangPreference) {
  const nextLang = resolvePrefLang(pref);
  const changed = pref !== currentPref || nextLang !== currentLang;
  currentPref = pref;
  currentLang = nextLang;
  try {
    localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    // ignore
  }
  applyDocumentLang(nextLang);
  if (changed) listeners.forEach((fn) => fn());
}

export function getLangPreference(): LangPreference {
  return currentPref;
}

export function setLang(lang: Lang) {
  setLangPreference(lang);
}

export function useLangPreference(): LangPreference {
  return useSyncExternalStore(subscribe, getLangPreference, getLangPreference);
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang, getLang);
}

export function t(zh: string, vars?: Record<string, string | number | null | undefined>): string {
  return translate(currentLang, zh, vars);
}

export function useT() {
  const lang = useLang();
  return useCallback(
    (zh: string, vars?: Record<string, string | number | null | undefined>) => translate(lang, zh, vars),
    [lang],
  );
}
