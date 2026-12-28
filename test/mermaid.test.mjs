import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildMermaidConfig, isMermaidLang, mermaidErrorMessage } from "../src/mermaidConfig.ts";
import {
  MERMAID_PREVIEW_HEIGHT_DEFAULT,
  MERMAID_PREVIEW_HEIGHT_MAX,
  MERMAID_PREVIEW_HEIGHT_MIN,
  clampMermaidPreviewHeight,
  clearMermaidPreviewHeight,
  mermaidPreviewHeightKey,
  readMermaidPreviewHeight,
  saveMermaidPreviewHeight,
} from "../src/mermaidConfig.ts";

const palette = {
  scheme: "light",
  bg: "#fafafa",
  panel: "#ffffff",
  subtleBg: "#f7f7f8",
  bgHover: "#f0f0f2",
  text: "#1f2328",
  muted: "#545a64",
  line: "#e8e8ea",
  lineStrong: "#d4d4d8",
  blue: "#2563eb",
  blueSoft: "rgba(37, 99, 235, .08)",
  amber: "#b45309",
  amberSoft: "#fff7e6",
  fontFamily: "system-ui, sans-serif",
  fontSize: "14px",
};

test("mermaid: 语言识别大小写与空白不敏感", () => {
  assert.equal(isMermaidLang("mermaid"), true);
  assert.equal(isMermaidLang("Mermaid"), true);
  assert.equal(isMermaidLang("  MERMAID "), true);
  assert.equal(isMermaidLang("markdown"), false);
  assert.equal(isMermaidLang(""), false);
  assert.equal(isMermaidLang("mermaid-js"), false);
});

test("mermaid: 配置使用 base 主题并跟随当前配色", () => {
  const light = buildMermaidConfig(palette);
  assert.equal(light.theme, "base");
  assert.equal(light.securityLevel, "strict");
  assert.equal(light.suppressErrorRendering, true);
  assert.equal(light.fontFamily, palette.fontFamily);
  const vars = light.themeVariables;
  assert.equal(vars.darkMode, false);
  assert.equal(vars.background, palette.bg);
  assert.equal(vars.primaryColor, palette.panel);
  assert.equal(vars.primaryTextColor, palette.text);
  assert.equal(vars.primaryBorderColor, palette.blue);
  assert.equal(vars.lineColor, palette.muted);
  assert.equal(vars.clusterBkg, palette.subtleBg);
  assert.equal(vars.noteBkgColor, palette.amberSoft);
  assert.equal(vars.fontSize, "14px");

  const dark = buildMermaidConfig({ ...palette, scheme: "dark", panel: "#212226", text: "#e6e8ec" });
  assert.equal(dark.themeVariables.darkMode, true);
  assert.equal(dark.themeVariables.primaryColor, "#212226");
  assert.equal(dark.themeVariables.primaryTextColor, "#e6e8ec");
});

test("mermaid: 渲染错误提取首行并截断", () => {
  assert.equal(mermaidErrorMessage(new Error("Parse error on line 1\nDetails here")), "Parse error on line 1");
  assert.equal(mermaidErrorMessage(new Error("   \n  second line  \nthird")), "second line");
  const long = "x".repeat(300);
  const msg = mermaidErrorMessage(new Error(long));
  assert.equal(msg.length, 178);
  assert.ok(msg.endsWith("…"));
  assert.equal(mermaidErrorMessage("plain string"), "plain string");
});

test("mermaid: 预览高度裁剪与按源码记忆", () => {
  assert.equal(clampMermaidPreviewHeight(0), MERMAID_PREVIEW_HEIGHT_MIN);
  assert.equal(clampMermaidPreviewHeight(9999), MERMAID_PREVIEW_HEIGHT_MAX);
  assert.equal(clampMermaidPreviewHeight(Number.NaN), MERMAID_PREVIEW_HEIGHT_DEFAULT);
  assert.equal(clampMermaidPreviewHeight(300.6), 301);
  assert.equal(clampMermaidPreviewHeight(300.2), 300);

  const keyA = mermaidPreviewHeightKey("flowchart TD\nA-->B");
  const keyB = mermaidPreviewHeightKey("flowchart TD\nA-->C");
  assert.equal(keyA, mermaidPreviewHeightKey("flowchart TD\nA-->B"));
  assert.notEqual(keyA, keyB);
  assert.match(keyA, /^pi-station:mermaid-preview-h:[0-9a-z]+$/);

  // 无 localStorage 时安全回退
  assert.equal(readMermaidPreviewHeight("flowchart TD"), null);
  const store = new Map();
  const previous = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    assert.equal(readMermaidPreviewHeight("flowchart TD"), null);
    saveMermaidPreviewHeight("flowchart TD", 520);
    assert.equal(readMermaidPreviewHeight("flowchart TD"), 520);
    // 越界值与非法值在读取时裁剪/忽略
    store.set(mermaidPreviewHeightKey("flowchart TD"), "99999");
    assert.equal(readMermaidPreviewHeight("flowchart TD"), MERMAID_PREVIEW_HEIGHT_MAX);
    store.set(mermaidPreviewHeightKey("flowchart TD"), "oops");
    assert.equal(readMermaidPreviewHeight("flowchart TD"), null);
    clearMermaidPreviewHeight("flowchart TD");
    assert.equal(readMermaidPreviewHeight("flowchart TD"), null);
  } finally {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
});

test("mermaid: 聊天页样式包含缩略图、源码切换、拖拽手柄与放大弹层", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(css, /\.mermaid-block\s+\.mermaid-thumb\s+svg\s*\{[^}]*max-height:\s*280px/);
  assert.match(css, /\.mermaid-block\s+\.mermaid-preview\s*\{/);
  assert.match(css, /\.mermaid-block\s+\.mermaid-resize\s*\{/);
  assert.match(css, /--mermaid-preview-h/);
  assert.match(css, /\.mermaid-block\s+\.mermaid-error-note\s*\{/);
  assert.match(css, /\.mermaid-modal\s*\{/);
  assert.match(css, /\.mermaid-modal-zoom-slider\s*\{/);
  assert.match(css, /\.mermaid-modal-preview\s+svg\s*\{/);
  assert.match(css, /\.mermaid-modal-source\s*\{/);
});

test("mermaid: 英文词条覆盖新增文案", () => {
  const en = readFileSync(new URL("../src/i18n-en.ts", import.meta.url), "utf8");
  for (const key of [
    "查看源码",
    "查看预览",
    "原始大小",
    "适应窗口",
    "点击放大查看",
    "拖拽调整预览大小，双击恢复默认",
    "调整 Mermaid 预览高度",
    "拖拽调整高度",
    "拖拽或 Shift+滚轮缩放",
    "缩放比例",
    "Mermaid 渲染失败：{msg}",
  ]) {
    assert.ok(en.includes(`"${key}":`), `缺少英文词条：${key}`);
  }
});
