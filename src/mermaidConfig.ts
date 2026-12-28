import type { InitializeConfig } from "mermaid";

/** 代码块语言是否为 mermaid（大小写与首尾空白不敏感） */
export function isMermaidLang(lang: string): boolean {
  return lang.trim().toLowerCase() === "mermaid";
}

/** 从当前主题的 CSS 变量读取 Mermaid 配色，保证预览图跟随浅色/深色/护眼主题 */
export interface MermaidPalette {
  scheme: "light" | "dark";
  bg: string;
  panel: string;
  subtleBg: string;
  bgHover: string;
  text: string;
  muted: string;
  line: string;
  lineStrong: string;
  blue: string;
  blueSoft: string;
  amber: string;
  amberSoft: string;
  fontFamily: string;
  fontSize: string;
}

export function readMermaidPalette(): MermaidPalette {
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  const read = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const scheme = root.dataset.scheme === "dark" ? "dark" : "light";
  return {
    scheme,
    bg: read("--bg", scheme === "dark" ? "#1a1b1e" : "#fafafa"),
    panel: read("--panel", scheme === "dark" ? "#212226" : "#ffffff"),
    subtleBg: read("--subtle-bg", scheme === "dark" ? "#26282e" : "#f7f7f8"),
    bgHover: read("--bg-hover", scheme === "dark" ? "#2b2d34" : "#f0f0f2"),
    text: read("--text", scheme === "dark" ? "#e6e8ec" : "#1f2328"),
    muted: read("--muted", scheme === "dark" ? "#a3aab8" : "#545a64"),
    line: read("--line", scheme === "dark" ? "#353840" : "#e8e8ea"),
    lineStrong: read("--line-strong", scheme === "dark" ? "#4a4e58" : "#d4d4d8"),
    blue: read("--blue", scheme === "dark" ? "#7cb0ff" : "#2563eb"),
    blueSoft: read("--blue-soft", scheme === "dark" ? "rgba(124, 176, 255, .13)" : "rgba(37, 99, 235, .08)"),
    amber: read("--amber", scheme === "dark" ? "#fbbf24" : "#b45309"),
    amberSoft: read("--amber-soft", scheme === "dark" ? "rgba(251, 191, 36, .12)" : "#fff7e6"),
    fontFamily: read("--font-sans", "sans-serif"),
    fontSize: read("--chat-font-size", "14px"),
  };
}

/** 构建传给 mermaid 的主题配置（纯函数，便于单测） */
export function buildMermaidConfig(p: MermaidPalette): InitializeConfig {
  return {
    theme: "base",
    securityLevel: "strict",
    startOnLoad: false,
    suppressErrorRendering: true,
    fontFamily: p.fontFamily,
    themeVariables: {
      darkMode: p.scheme === "dark",
      background: p.bg,
      fontFamily: p.fontFamily,
      fontSize: p.fontSize,
      primaryColor: p.panel,
      primaryTextColor: p.text,
      primaryBorderColor: p.blue,
      secondaryColor: p.subtleBg,
      secondaryTextColor: p.text,
      secondaryBorderColor: p.line,
      tertiaryColor: p.bgHover,
      tertiaryTextColor: p.text,
      tertiaryBorderColor: p.line,
      textColor: p.text,
      lineColor: p.muted,
      mainBkg: p.panel,
      nodeBorder: p.blue,
      nodeTextColor: p.text,
      clusterBkg: p.subtleBg,
      clusterBorder: p.line,
      titleColor: p.text,
      edgeLabelBackground: p.bg,
      noteBkgColor: p.amberSoft,
      noteTextColor: p.text,
      noteBorderColor: p.amber,
      actorBkg: p.panel,
      actorBorder: p.blue,
      actorTextColor: p.text,
      actorLineColor: p.lineStrong,
      signalColor: p.text,
      signalTextColor: p.text,
      labelBoxBkgColor: p.panel,
      labelBoxBorderColor: p.blue,
      labelTextColor: p.text,
      loopTextColor: p.text,
      activationBkgColor: p.blueSoft,
      activationBorderColor: p.blue,
      sequenceNumberColor: p.bg,
    },
  };
}

/** 提取 Mermaid 渲染错误的简短信息（取首个非空行并截断） */
export function mermaidErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const line = raw.split("\n").map((s) => s.trim()).find(Boolean) ?? "unknown error";
  return line.length > 180 ? `${line.slice(0, 177)}…` : line;
}

export const MERMAID_PREVIEW_HEIGHT_DEFAULT = 280;
export const MERMAID_PREVIEW_HEIGHT_MIN = 120;
export const MERMAID_PREVIEW_HEIGHT_MAX = 1200;

/** 裁剪聊天页 Mermaid 预览高度（纯函数，便于单测） */
export function clampMermaidPreviewHeight(value: number): number {
  if (!Number.isFinite(value)) return MERMAID_PREVIEW_HEIGHT_DEFAULT;
  return Math.round(Math.min(MERMAID_PREVIEW_HEIGHT_MAX, Math.max(MERMAID_PREVIEW_HEIGHT_MIN, value)));
}

/** 按源码内容生成稳定的本地存储键，让每张图分别记住自己手动调整的高度 */
export function mermaidPreviewHeightKey(source: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < source.length; i++) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `pi-station:mermaid-preview-h:${(hash >>> 0).toString(36)}`;
}

export function readMermaidPreviewHeight(source: string): number | null {
  try {
    const raw = localStorage.getItem(mermaidPreviewHeightKey(source));
    if (raw === null) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? clampMermaidPreviewHeight(value) : null;
  } catch {
    return null;
  }
}

export function saveMermaidPreviewHeight(source: string, height: number): void {
  try {
    localStorage.setItem(mermaidPreviewHeightKey(source), String(clampMermaidPreviewHeight(height)));
  } catch {
    // 本地存储不可用时忽略，仅本次会话生效
  }
}

export function clearMermaidPreviewHeight(source: string): void {
  try {
    localStorage.removeItem(mermaidPreviewHeightKey(source));
  } catch {
    // ignore
  }
}
